import { Router } from "express";
import { Types } from "mongoose";
import { CollectionRequest, RequestStatus } from "../models/CollectionRequest.js";
import { CollectionCategory } from "../models/CollectionCategory.js";
import { CollectionArea } from "../models/CollectionArea.js";
import { User } from "../models/User.js";
import { RecyclingRecord } from "../models/RecyclingRecord.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";
import { generateRequestNumber } from "../utils/requestNumber.js";
import { escapeRegex, parsePagination, parseSaneDate } from "../utils/queryHelpers.js";
import {
  assertValidStatusTransition,
  CANCELLABLE_STATUSES,
} from "../utils/statusTransitions.js";
import { createNotification, notifyAllAdmins } from "../services/notification.service.js";
import {
  approveRequestSchema,
  cancelRequestSchema,
  createRequestSchema,
  reassignOperatorSchema,
  recordCollectionSchema,
  rejectRequestSchema,
  schedulePickupSchema,
} from "../utils/validators.js";

const router = Router();

// Customer creates a new waste collection request
router.post(
  "/",
  authenticate,
  requireRole("CUSTOMER"),
  asyncHandler(async (req, res) => {
    const parsed = createRequestSchema.parse(req.body);

    // Validate active area
    const area = await CollectionArea.findOne({ _id: parsed.areaId, isActive: true }).lean();
    if (!area) {
      throw new AppError(
        "Selected collection area is not active or does not exist.",
        400,
        "INVALID_AREA"
      );
    }

    // Reject duplicate categories in the same collection request
    const uniqueCategoryIds = [...new Set(parsed.items.map((i) => i.categoryId))];
    if (uniqueCategoryIds.length !== parsed.items.length) {
      throw new AppError(
        "Duplicate waste categories are not allowed in the same collection request.",
        400,
        "DUPLICATE_CATEGORY_IN_REQUEST"
      );
    }
    const categories = await CollectionCategory.find({
      _id: { $in: uniqueCategoryIds },
      isActive: true,
    }).lean();

    if (categories.length !== uniqueCategoryIds.length) {
      throw new AppError(
        "One or more selected waste categories are inactive or invalid.",
        400,
        "INVALID_CATEGORIES"
      );
    }

    const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));

    // Build item snapshots with current Admin-defined unit prices
    let estimatedWeightTotalKg = 0;
    let estimatedFee = 0;

    const itemSnapshots = parsed.items.map((item) => {
      const cat = categoryMap.get(item.categoryId)!;
      const weight = Number(item.estimatedWeightKg);
      estimatedWeightTotalKg += weight;
      estimatedFee += weight * cat.pricePerKg;

      return {
        categoryId: cat._id,
        categoryName: cat.name,
        unitPricePerKg: cat.pricePerKg,
        estimatedWeightKg: weight,
        description: item.description || "",
        wasteImageUrl: item.wasteImageUrl || "",
      };
    });

    estimatedWeightTotalKg = Number(estimatedWeightTotalKg.toFixed(2));
    estimatedFee = Number(estimatedFee.toFixed(2));

    const preferredDate = parseSaneDate(parsed.preferredDate);
    if (!preferredDate) {
      throw new AppError(
        "Invalid preferred pickup date. Please enter a valid date between 2020 and 2100.",
        400,
        "INVALID_DATE"
      );
    }

    const request = await CollectionRequest.create({
      requestNumber: generateRequestNumber(),
      customerId: new Types.ObjectId(req.user!.id),
      customerSnapshot: {
        name: req.user!.name,
        email: req.user!.email,
        phone: req.user!.phone || "",
      },
      items: itemSnapshots,
      estimatedWeightTotalKg,
      estimatedFee,
      pickupAddress: parsed.pickupAddress,
      areaId: area._id,
      areaName: area.name,
      city: area.city,
      preferredDate,
      preferredTimeSlot: parsed.preferredTimeSlot,
      additionalInstructions: parsed.additionalInstructions || "",
      status: "REQUESTED",
      paymentStatus: "UNPAID",
      statusHistory: [
        {
          status: "REQUESTED",
          note: "Collection request submitted by customer",
          changedBy: new Types.ObjectId(req.user!.id),
          changedAt: new Date(),
        },
      ],
    });

    await notifyAllAdmins({
      title: "New Waste Collection Request",
      message: `${req.user!.name} submitted request ${request.requestNumber} (${estimatedWeightTotalKg} kg est.) in ${area.name}, ${area.city}.`,
      type: "NEW_REQUEST",
      relatedRequestId: request._id,
    });

    res.status(201).json({
      success: true,
      message: "Waste collection request submitted successfully.",
      data: request,
    });
  })
);

// List requests with role scoping + advanced search, filtering, sorting, and pagination
router.get(
  "/",
  authenticate,
  asyncHandler(async (req, res) => {
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();
    const paymentStatus = String(req.query.paymentStatus || "").trim();
    const sortBy = String(req.query.sortBy || "createdAt");
    const sortOrder = req.query.sortOrder === "asc" ? 1 : -1;
    const { page, limit, skip } = parsePagination(req.query, 10);

    const filter: Record<string, unknown> = {};

    // Strict ownership scoping by role
    if (req.user!.role === "CUSTOMER") {
      filter.customerId = new Types.ObjectId(req.user!.id);
    } else if (req.user!.role === "OPERATOR") {
      filter.assignedOperatorId = new Types.ObjectId(req.user!.id);
    }

    if (status && status !== "ALL") {
      filter.status = status;
    }
    if (paymentStatus && paymentStatus !== "ALL") {
      filter.paymentStatus = paymentStatus;
    }
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { requestNumber: { $regex: safeSearch, $options: "i" } },
        { "customerSnapshot.name": { $regex: safeSearch, $options: "i" } },
        { "customerSnapshot.email": { $regex: safeSearch, $options: "i" } },
        { areaName: { $regex: safeSearch, $options: "i" } },
        { pickupAddress: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const allowedSort = [
      "createdAt",
      "preferredDate",
      "estimatedFee",
      "finalFee",
      "status",
      "paymentStatus",
      "requestNumber",
    ];
    const sortField = allowedSort.includes(sortBy) ? sortBy : "createdAt";

    const [requests, total] = await Promise.all([
      CollectionRequest.find(filter)
        .sort({ [sortField]: sortOrder })
        .skip(skip)
        .limit(limit)
        .lean(),
      CollectionRequest.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: requests,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  })
);

// Get single request details with strict resource ownership check
router.get(
  "/:id",
  authenticate,
  asyncHandler(async (req, res) => {
    const request = await CollectionRequest.findById(req.params.id).lean();
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (
      req.user!.role === "CUSTOMER" &&
      request.customerId.toString() !== req.user!.id
    ) {
      throw new AppError("You do not have permission to view this request.", 403, "FORBIDDEN");
    }

    if (
      req.user!.role === "OPERATOR" &&
      request.assignedOperatorId?.toString() !== req.user!.id
    ) {
      throw new AppError(
        "You can only access collection requests assigned to you.",
        403,
        "FORBIDDEN"
      );
    }

    const [recyclingRecords, paymentTransactions] = await Promise.all([
      RecyclingRecord.find({ requestId: request._id }).sort({ createdAt: 1 }).lean(),
      PaymentTransaction.find({ requestId: request._id }).sort({ createdAt: -1 }).lean(),
    ]);

    res.json({
      success: true,
      data: {
        ...request,
        recyclingRecords,
        paymentTransactions,
      },
    });
  })
);

// Admin: approve request and assign an active Operator
router.patch(
  "/:id/approve",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = approveRequestSchema.parse(req.body);
    const request = await CollectionRequest.findById(req.params.id);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    assertValidStatusTransition(request.status as RequestStatus, "APPROVED");

    const operator = await User.findOne({
      _id: parsed.operatorId,
      role: "OPERATOR",
      isActive: true,
    }).lean();
    if (!operator) {
      throw new AppError("Selected operator is inactive or not found.", 400, "INVALID_OPERATOR");
    }

    request.assignedOperatorId = operator._id as Types.ObjectId;
    request.operatorSnapshot = {
      name: operator.name,
      email: operator.email,
      phone: operator.phone || "",
    };
    request.status = "APPROVED";
    request.statusHistory.push({
      status: "APPROVED",
      note: parsed.note || `Approved and assigned to ${operator.name}`,
      changedBy: new Types.ObjectId(req.user!.id),
      changedAt: new Date(),
    });

    await request.save();

    await Promise.all([
      createNotification({
        recipientId: request.customerId,
        title: "Collection Request Approved",
        message: `Your request ${request.requestNumber} has been approved and assigned to operator ${operator.name}.`,
        type: "REQUEST_APPROVED",
        relatedRequestId: request._id,
      }),
      createNotification({
        recipientId: operator._id,
        title: "New Pickup Assigned",
        message: `Request ${request.requestNumber} in ${request.areaName} has been assigned to you. Please confirm the pickup schedule.`,
        type: "OPERATOR_ASSIGNED",
        relatedRequestId: request._id,
      }),
    ]);

    res.json({
      success: true,
      message: "Request approved and operator assigned.",
      data: request,
    });
  })
);

// Admin: reassign operator before collection starts
router.patch(
  "/:id/reassign",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = reassignOperatorSchema.parse(req.body);
    const request = await CollectionRequest.findById(req.params.id);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (!["APPROVED", "SCHEDULED"].includes(request.status)) {
      throw new AppError(
        "Operator can only be reassigned before collection starts (APPROVED or SCHEDULED).",
        400,
        "CANNOT_REASSIGN"
      );
    }

    const operator = await User.findOne({
      _id: parsed.operatorId,
      role: "OPERATOR",
      isActive: true,
    }).lean();
    if (!operator) {
      throw new AppError("Selected operator is inactive or not found.", 400, "INVALID_OPERATOR");
    }

    request.assignedOperatorId = operator._id as Types.ObjectId;
    request.operatorSnapshot = {
      name: operator.name,
      email: operator.email,
      phone: operator.phone || "",
    };
    request.statusHistory.push({
      status: request.status,
      note: parsed.note || `Operator reassigned to ${operator.name}`,
      changedBy: new Types.ObjectId(req.user!.id),
      changedAt: new Date(),
    });

    await request.save();

    await Promise.all([
      createNotification({
        recipientId: operator._id,
        title: "Pickup Request Reassigned to You",
        message: `Request ${request.requestNumber} has been assigned to you.`,
        type: "OPERATOR_ASSIGNED",
        relatedRequestId: request._id,
      }),
      createNotification({
        recipientId: request.customerId,
        title: "Operator Updated",
        message: `Operator ${operator.name} is now assigned to your request ${request.requestNumber}.`,
        type: "OPERATOR_ASSIGNED",
        relatedRequestId: request._id,
      }),
    ]);

    res.json({
      success: true,
      message: "Operator reassigned successfully.",
      data: request,
    });
  })
);

// Admin: reject request before collection starts
router.patch(
  "/:id/reject",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = rejectRequestSchema.parse(req.body);
    const request = await CollectionRequest.findById(req.params.id);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    assertValidStatusTransition(request.status as RequestStatus, "REJECTED");

    request.status = "REJECTED";
    request.rejectionReason = parsed.rejectionReason;
    request.statusHistory.push({
      status: "REJECTED",
      note: parsed.rejectionReason,
      changedBy: new Types.ObjectId(req.user!.id),
      changedAt: new Date(),
    });

    await request.save();

    await createNotification({
      recipientId: request.customerId,
      title: "Collection Request Rejected",
      message: `Your request ${request.requestNumber} was rejected. Reason: ${parsed.rejectionReason}`,
      type: "REQUEST_REJECTED",
      relatedRequestId: request._id,
    });

    res.json({
      success: true,
      message: "Request rejected.",
      data: request,
    });
  })
);

// Customer (own) or Admin: cancel eligible request before collection starts
router.patch(
  "/:id/cancel",
  authenticate,
  requireRole("CUSTOMER", "ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = cancelRequestSchema.parse(req.body || {});
    const request = await CollectionRequest.findById(req.params.id);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (
      req.user!.role === "CUSTOMER" &&
      request.customerId.toString() !== req.user!.id
    ) {
      throw new AppError("You can only cancel your own requests.", 403, "FORBIDDEN");
    }

    if (!CANCELLABLE_STATUSES.includes(request.status as RequestStatus)) {
      throw new AppError(
        `Requests in ${request.status} status cannot be cancelled. Only REQUESTED, APPROVED, or SCHEDULED requests can be cancelled.`,
        400,
        "CANNOT_CANCEL"
      );
    }

    request.status = "CANCELLED";
    request.cancellationReason = parsed.cancellationReason;
    request.cancelledBy = new Types.ObjectId(req.user!.id);
    request.statusHistory.push({
      status: "CANCELLED",
      note: parsed.cancellationReason || `Cancelled by ${req.user!.role.toLowerCase()}`,
      changedBy: new Types.ObjectId(req.user!.id),
      changedAt: new Date(),
    });

    await request.save();

    if (request.assignedOperatorId) {
      await createNotification({
        recipientId: request.assignedOperatorId,
        title: "Assigned Request Cancelled",
        message: `Request ${request.requestNumber} has been cancelled.`,
        type: "REQUEST_CANCELLED",
        relatedRequestId: request._id,
      });
    }

    if (req.user!.role === "ADMIN") {
      await createNotification({
        recipientId: request.customerId,
        title: "Collection Request Cancelled",
        message: `Your request ${request.requestNumber} was cancelled by Admin. ${parsed.cancellationReason || ""}`,
        type: "REQUEST_CANCELLED",
        relatedRequestId: request._id,
      });
    } else {
      await notifyAllAdmins({
        title: "Request Cancelled by Customer",
        message: `Customer ${req.user!.name} cancelled request ${request.requestNumber}.`,
        type: "REQUEST_CANCELLED",
        relatedRequestId: request._id,
      });
    }

    res.json({
      success: true,
      message: "Collection request cancelled.",
      data: request,
    });
  })
);

// Operator: confirm pickup schedule
router.patch(
  "/:id/schedule",
  authenticate,
  requireRole("OPERATOR"),
  asyncHandler(async (req, res) => {
    const parsed = schedulePickupSchema.parse(req.body);
    const request = await CollectionRequest.findById(req.params.id);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (request.assignedOperatorId?.toString() !== req.user!.id) {
      throw new AppError("This request is not assigned to you.", 403, "FORBIDDEN");
    }

    if (!["APPROVED", "SCHEDULED"].includes(request.status)) {
      throw new AppError(
        `Cannot schedule pickup for request in ${request.status} status.`,
        400,
        "INVALID_STATUS_TRANSITION"
      );
    }

    const confirmedDate = parseSaneDate(parsed.confirmedPickupDate);
    if (!confirmedDate) {
      throw new AppError(
        "Invalid confirmed pickup date. Please enter a valid date between 2020 and 2100.",
        400,
        "INVALID_DATE"
      );
    }

    request.confirmedPickupDate = confirmedDate;
    request.confirmedTimeSlot = parsed.confirmedTimeSlot;
    request.status = "SCHEDULED";
    request.statusHistory.push({
      status: "SCHEDULED",
      note:
        parsed.note ||
        `Pickup scheduled for ${confirmedDate.toISOString().slice(0, 10)} (${parsed.confirmedTimeSlot})`,
      changedBy: new Types.ObjectId(req.user!.id),
      changedAt: new Date(),
    });

    await request.save();

    await createNotification({
      recipientId: request.customerId,
      title: "Pickup Scheduled",
      message: `Operator ${req.user!.name} confirmed pickup for request ${request.requestNumber} on ${confirmedDate.toLocaleDateString()} (${parsed.confirmedTimeSlot}).`,
      type: "PICKUP_SCHEDULED",
      relatedRequestId: request._id,
    });

    res.json({
      success: true,
      message: "Pickup schedule confirmed.",
      data: request,
    });
  })
);

// Operator: record actual collected waste quantities
router.patch(
  "/:id/collect",
  authenticate,
  requireRole("OPERATOR"),
  asyncHandler(async (req, res) => {
    const parsed = recordCollectionSchema.parse(req.body);
    const request = await CollectionRequest.findById(req.params.id);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (request.assignedOperatorId?.toString() !== req.user!.id) {
      throw new AppError("This request is not assigned to you.", 403, "FORBIDDEN");
    }

    assertValidStatusTransition(request.status as RequestStatus, "COLLECTED");

    const weightMap = new Map(
      parsed.items.map((i) => [i.categoryId, Number(i.actualWeightKg)])
    );

    let actualWeightTotalKg = 0;
    for (const item of request.items) {
      const actualWeight = weightMap.get(item.categoryId.toString());
      if (actualWeight === undefined || actualWeight <= 0 || Number.isNaN(actualWeight)) {
        throw new AppError(
          `Valid positive actual weight is required for category "${item.categoryName}".`,
          400,
          "INVALID_ACTUAL_WEIGHT"
        );
      }
      item.actualWeightKg = Number(actualWeight.toFixed(2));
      actualWeightTotalKg += item.actualWeightKg;
    }

    request.actualWeightTotalKg = Number(actualWeightTotalKg.toFixed(2));
    request.collectionProofImage = parsed.collectionProofImage || "";
    request.collectionNotes = parsed.collectionNotes || "";
    request.collectedAt = parsed.collectedAt ? new Date(parsed.collectedAt) : new Date();
    request.status = "COLLECTED";
    request.statusHistory.push({
      status: "COLLECTED",
      note: `Waste collected (${request.actualWeightTotalKg} kg actual total)`,
      changedBy: new Types.ObjectId(req.user!.id),
      changedAt: new Date(),
    });

    await request.save();

    await createNotification({
      recipientId: request.customerId,
      title: "Waste Collected",
      message: `Your waste for request ${request.requestNumber} (${request.actualWeightTotalKg} kg) has been collected.`,
      type: "WASTE_COLLECTED",
      relatedRequestId: request._id,
    });

    res.json({
      success: true,
      message: "Waste collection recorded. Please confirm final fee calculation.",
      data: request,
    });
  })
);

// Operator: trigger backend final fee calculation (Operators NEVER set unit prices or arbitrary amounts)
router.patch(
  "/:id/confirm-fee",
  authenticate,
  requireRole("OPERATOR"),
  asyncHandler(async (req, res) => {
    const request = await CollectionRequest.findById(req.params.id);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    if (request.assignedOperatorId?.toString() !== req.user!.id) {
      throw new AppError("This request is not assigned to you.", 403, "FORBIDDEN");
    }

    assertValidStatusTransition(request.status as RequestStatus, "AWAITING_PAYMENT");

    let finalFee = 0;
    for (const item of request.items) {
      if (!item.actualWeightKg || item.actualWeightKg <= 0) {
        throw new AppError(
          `Missing valid actual weight for "${item.categoryName}". Record collection first.`,
          400,
          "MISSING_ACTUAL_WEIGHT"
        );
      }
      finalFee += item.actualWeightKg * item.unitPricePerKg;
    }

    request.finalFee = Number(finalFee.toFixed(2));
    request.status = "AWAITING_PAYMENT";
    request.statusHistory.push({
      status: "AWAITING_PAYMENT",
      note: `Final collection fee calculated: BDT ${request.finalFee.toFixed(2)}`,
      changedBy: new Types.ObjectId(req.user!.id),
      changedAt: new Date(),
    });

    await request.save();

    await createNotification({
      recipientId: request.customerId,
      title: "Final Fee Ready — Payment Required",
      message: `Final fee for request ${request.requestNumber} is BDT ${request.finalFee.toFixed(2)}. Please complete payment from your dashboard.`,
      type: "AWAITING_PAYMENT",
      relatedRequestId: request._id,
    });

    res.json({
      success: true,
      message: `Final collection fee calculated (BDT ${request.finalFee.toFixed(2)}) and sent to customer.`,
      data: request,
    });
  })
);

// Admin: delete request ONLY if it has no collection or payment records
router.delete(
  "/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const request = await CollectionRequest.findById(req.params.id);
    if (!request) {
      throw new AppError("Collection request not found.", 404, "REQUEST_NOT_FOUND");
    }

    const [paymentCount, recyclingCount] = await Promise.all([
      PaymentTransaction.countDocuments({ requestId: request._id }),
      RecyclingRecord.countDocuments({ requestId: request._id }),
    ]);

    const hasCollectionData =
      request.collectedAt ||
      request.actualWeightTotalKg ||
      ["COLLECTED", "AWAITING_PAYMENT", "PAID", "COMPLETED"].includes(request.status);

    if (hasCollectionData || paymentCount > 0 || recyclingCount > 0) {
      throw new AppError(
        "Cannot delete requests that contain collection, payment, or recycling records.",
        400,
        "CANNOT_DELETE_ACTIVE_RECORD"
      );
    }

    await request.deleteOne();
    res.json({
      success: true,
      message: "Collection request deleted.",
    });
  })
);

export default router;
