import { Router } from "express";
import { Types } from "mongoose";
import { CollectionRequest, RequestStatus } from "../models/CollectionRequest.js";
import { RecyclingRecord } from "../models/RecyclingRecord.js";
import { RecyclingCenter } from "../models/RecyclingCenter.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";
import { saveRecyclingRecordSchema } from "../utils/validators.js";
import { assertValidStatusTransition } from "../utils/statusTransitions.js";
import { createNotification, notifyAllAdmins } from "../services/notification.service.js";

const router = Router();

// List recycling workspace requests (Operator sees own PAID/COMPLETED requests; Admin sees all)
router.get(
  "/",
  authenticate,
  requireRole("OPERATOR", "ADMIN"),
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {
      status: { $in: ["PAID", "COMPLETED"] },
      paymentStatus: "PAID",
    };

    if (req.user!.role === "OPERATOR") {
      filter.assignedOperatorId = new Types.ObjectId(req.user!.id);
    }

    const requests = await CollectionRequest.find(filter).sort({ updatedAt: -1 }).lean();
    const requestIds = requests.map((r) => r._id);
    const records = await RecyclingRecord.find({ requestId: { $in: requestIds } }).lean();

    const recordsByRequest = new Map<string, typeof records>();
    for (const rec of records) {
      const key = rec.requestId.toString();
      const arr = recordsByRequest.get(key) || [];
      arr.push(rec);
      recordsByRequest.set(key, arr);
    }

    const data = requests.map((r) => ({
      ...r,
      recyclingRecords: recordsByRequest.get(r._id.toString()) || [],
    }));

    res.json({ success: true, data });
  })
);

// Operator: save/update recycling quantities for a category in a PAID request
router.post(
  "/:requestId",
  authenticate,
  requireRole("OPERATOR"),
  asyncHandler(async (req, res) => {
    const parsed = saveRecyclingRecordSchema.parse(req.body);
    const request = await CollectionRequest.findById(req.params.requestId);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (request.assignedOperatorId?.toString() !== req.user!.id) {
      throw new AppError(
        "You can only record recycling for your assigned requests.",
        403,
        "FORBIDDEN"
      );
    }

    if (request.paymentStatus !== "PAID" || request.status !== "PAID") {
      throw new AppError(
        "Recycling can only be recorded after payment is verified (status PAID).",
        400,
        "PAYMENT_REQUIRED_BEFORE_RECYCLING"
      );
    }

    const item = request.items.find(
      (i) => i.categoryId.toString() === parsed.categoryId
    );
    if (!item || !item.actualWeightKg) {
      throw new AppError(
        "Waste category not found in this collection request or missing actual weight.",
        400,
        "INVALID_CATEGORY_ITEM"
      );
    }

    // Strict validation: Recyclable + Non-Recyclable MUST equal Actual Collected Weight
    const sum = Number((parsed.recyclableWeightKg + parsed.nonRecyclableWeightKg).toFixed(2));
    const actual = Number(item.actualWeightKg.toFixed(2));
    if (Math.abs(sum - actual) > 0.01) {
      throw new AppError(
        `Recyclable weight (${parsed.recyclableWeightKg} kg) + Non-recyclable weight (${parsed.nonRecyclableWeightKg} kg) = ${sum} kg, which must equal actual collected weight (${actual} kg).`,
        400,
        "WEIGHT_MISMATCH"
      );
    }

    let recyclingCenterId: Types.ObjectId | undefined;
    let recyclingCenterName = "";

    if (parsed.recyclingCenterId) {
      const center = await RecyclingCenter.findOne({
        _id: parsed.recyclingCenterId,
        isActive: true,
      }).lean();
      if (!center) {
        throw new AppError(
          "Selected recycling center is inactive or does not exist.",
          400,
          "INVALID_RECYCLING_CENTER"
        );
      }
      recyclingCenterId = center._id as Types.ObjectId;
      recyclingCenterName = center.name;
    }

    const record = await RecyclingRecord.findOneAndUpdate(
      {
        requestId: request._id,
        categoryId: item.categoryId,
      },
      {
        $set: {
          requestNumber: request.requestNumber,
          operatorId: new Types.ObjectId(req.user!.id),
          categoryName: item.categoryName,
          actualWeightKg: actual,
          recyclableWeightKg: Number(parsed.recyclableWeightKg.toFixed(2)),
          nonRecyclableWeightKg: Number(parsed.nonRecyclableWeightKg.toFixed(2)),
          recyclingCenterId,
          recyclingCenterName,
          processingNotes: parsed.processingNotes || "",
          processingStatus: parsed.processingStatus,
          processedAt: parsed.processingStatus === "PROCESSED" ? new Date() : undefined,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    res.json({
      success: true,
      message: `Recycling record saved for ${item.categoryName}.`,
      data: record,
    });
  })
);

// Operator: mark request COMPLETED once every category has been PROCESSED
router.patch(
  "/:requestId/complete",
  authenticate,
  requireRole("OPERATOR"),
  asyncHandler(async (req, res) => {
    const request = await CollectionRequest.findById(req.params.requestId);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (request.assignedOperatorId?.toString() !== req.user!.id) {
      throw new AppError("You can only complete your assigned requests.", 403, "FORBIDDEN");
    }

    if (request.paymentStatus !== "PAID") {
      throw new AppError("Cannot complete request before payment is verified.", 400, "UNPAID");
    }

    assertValidStatusTransition(request.status as RequestStatus, "COMPLETED");

    const records = await RecyclingRecord.find({ requestId: request._id }).lean();
    const processedCategoryIds = new Set(
      records
        .filter((r) => r.processingStatus === "PROCESSED")
        .map((r) => r.categoryId.toString())
    );

    const unprocessed = request.items.filter(
      (item) => !processedCategoryIds.has(item.categoryId.toString())
    );

    if (unprocessed.length > 0) {
      throw new AppError(
        `All waste categories must be PROCESSED before completing the request. Pending: ${unprocessed.map((u) => u.categoryName).join(", ")}.`,
        400,
        "CATEGORIES_UNPROCESSED"
      );
    }

    request.status = "COMPLETED";
    request.statusHistory.push({
      status: "COMPLETED",
      note: "All waste categories sorted and processed for recycling.",
      changedBy: new Types.ObjectId(req.user!.id),
      changedAt: new Date(),
    });
    await request.save();

    await Promise.all([
      createNotification({
        recipientId: request.customerId,
        title: "Recycling & Collection Completed",
        message: `Your request ${request.requestNumber} is now COMPLETED. View your recycling breakdown in your request details.`,
        type: "RECYCLING_COMPLETED",
        relatedRequestId: request._id,
      }),
      notifyAllAdmins({
        title: "Collection Request Completed",
        message: `Operator ${req.user!.name} completed recycling processing for request ${request.requestNumber}.`,
        type: "RECYCLING_COMPLETED",
        relatedRequestId: request._id,
      }),
    ]);

    res.json({
      success: true,
      message: "Collection request marked as COMPLETED.",
      data: request,
    });
  })
);

export default router;
