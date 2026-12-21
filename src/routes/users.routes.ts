import { Router } from "express";
import { Types } from "mongoose";
import { User } from "../models/User.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { getAuth } from "../config/auth.js";
import { getNativeDb } from "../config/db.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";
import { escapeRegex, parsePagination } from "../utils/queryHelpers.js";
import {
  createOperatorSchema,
  updateOperatorSchema,
  updateProfileSchema,
} from "../utils/validators.js";

const router = Router();

// Get authenticated user profile
router.get(
  "/me",
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user!.id).lean();
    if (!user) {
      throw new AppError("User not found.", 404, "USER_NOT_FOUND");
    }
    res.json({ success: true, data: user });
  })
);

// Update authenticated user profile (role & isActive are strictly forbidden from self-modification)
router.patch(
  "/me",
  authenticate,
  asyncHandler(async (req, res) => {
    const parsed = updateProfileSchema.parse(req.body);
    const updated = await User.findByIdAndUpdate(
      req.user!.id,
      { $set: parsed },
      { new: true, runValidators: true }
    ).lean();

    if (!updated) {
      throw new AppError("User not found.", 404, "USER_NOT_FOUND");
    }

    res.json({
      success: true,
      message: "Profile updated successfully.",
      data: updated,
    });
  })
);

// Admin: list all operators with search, status filter, pagination, and collection stats
router.get(
  "/operators",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const search = String(req.query.search || "").trim();
    const statusFilter = String(req.query.status || "all");
    const { page, limit, skip } = parsePagination(req.query, 20);

    const filter: Record<string, unknown> = { role: "OPERATOR" };
    if (statusFilter === "active") filter.isActive = true;
    if (statusFilter === "inactive") filter.isActive = false;
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { email: { $regex: safeSearch, $options: "i" } },
        { phone: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const [operators, total] = await Promise.all([
      User.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    const operatorIds = operators.map((op) => new Types.ObjectId(op._id.toString()));
    const statsAgg = await CollectionRequest.aggregate([
      { $match: { assignedOperatorId: { $in: operatorIds } } },
      {
        $group: {
          _id: "$assignedOperatorId",
          totalAssigned: { $sum: 1 },
          completedCount: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
          activeCount: {
            $sum: {
              $cond: [{ $in: ["$status", ["APPROVED", "SCHEDULED", "COLLECTED", "AWAITING_PAYMENT", "PAID"]] }, 1, 0],
            },
          },
          totalWeightCollectedKg: { $sum: { $ifNull: ["$actualWeightTotalKg", 0] } },
        },
      },
    ]);

    const statsMap = new Map(statsAgg.map((s) => [s._id.toString(), s]));
    const enriched = operators.map((op) => ({
      ...op,
      stats: statsMap.get(op._id.toString()) || {
        totalAssigned: 0,
        completedCount: 0,
        activeCount: 0,
        totalWeightCollectedKg: 0,
      },
    }));

    res.json({
      success: true,
      data: enriched,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  })
);

// Admin: view single operator details + assigned requests + stats
router.get(
  "/operators/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const operator = await User.findOne({ _id: req.params.id, role: "OPERATOR" }).lean();
    if (!operator) {
      throw new AppError("Operator not found.", 404, "OPERATOR_NOT_FOUND");
    }

    const assignedRequests = await CollectionRequest.find({
      assignedOperatorId: operator._id,
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const stats = {
      totalAssigned: assignedRequests.length,
      completedCount: assignedRequests.filter((r) => r.status === "COMPLETED").length,
      scheduledCount: assignedRequests.filter((r) => r.status === "SCHEDULED").length,
      totalWeightCollectedKg: assignedRequests.reduce(
        (sum, r) => sum + (r.actualWeightTotalKg || 0),
        0
      ),
    };

    res.json({
      success: true,
      data: {
        operator,
        stats,
        assignedRequests,
      },
    });
  })
);

// Admin: create Operator account through trusted backend Better Auth flow
router.post(
  "/operators",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = createOperatorSchema.parse(req.body);

    const existing = await User.findOne({ email: parsed.email }).lean();
    if (existing) {
      throw new AppError("An account with this email already exists.", 409, "EMAIL_EXISTS");
    }

    const auth = getAuth();
    const created = await auth.api.signUpEmail({
      body: {
        name: parsed.name,
        email: parsed.email,
        password: parsed.password,
        phone: parsed.phone,
      },
    });

    if (!created?.user?.id) {
      throw new AppError("Failed to create operator account.", 500, "OPERATOR_CREATE_FAILED");
    }

    // Elevate role to OPERATOR strictly on the backend
    const operator = await User.findByIdAndUpdate(
      created.user.id,
      {
        $set: {
          role: "OPERATOR",
          phone: parsed.phone,
          isActive: true,
          emailVerified: true,
        },
      },
      { new: true }
    ).lean();

    res.status(201).json({
      success: true,
      message: "Operator account created successfully.",
      data: operator,
    });
  })
);

// Admin: update operator info or active status
router.patch(
  "/operators/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = updateOperatorSchema.parse(req.body);
    const operator = await User.findOneAndUpdate(
      { _id: req.params.id, role: "OPERATOR" },
      { $set: parsed },
      { new: true, runValidators: true }
    ).lean();

    if (!operator) {
      throw new AppError("Operator not found.", 404, "OPERATOR_NOT_FOUND");
    }

    // If deactivated, also invalidate active Better Auth sessions for this operator
    if (parsed.isActive === false) {
      const db = getNativeDb();
      await db.collection("session").deleteMany({
        userId: new Types.ObjectId(operator._id.toString()),
      });
    }

    res.json({
      success: true,
      message: "Operator updated successfully.",
      data: operator,
    });
  })
);

// Admin: delete unused operator, or deactivate if they have existing collection records
router.delete(
  "/operators/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const operator = await User.findOne({ _id: req.params.id, role: "OPERATOR" });
    if (!operator) {
      throw new AppError("Operator not found.", 404, "OPERATOR_NOT_FOUND");
    }

    const assignedCount = await CollectionRequest.countDocuments({
      assignedOperatorId: operator._id,
    });

    const db = getNativeDb();
    await db.collection("session").deleteMany({
      userId: new Types.ObjectId(operator._id.toString()),
    });

    if (assignedCount > 0) {
      operator.isActive = false;
      await operator.save();
      return res.json({
        success: true,
        action: "DEACTIVATED",
        message:
          "Operator has existing collection records, so the account has been deactivated instead of deleted.",
        data: operator,
      });
    }

    await db.collection("account").deleteMany({
      userId: new Types.ObjectId(operator._id.toString()),
    });
    await operator.deleteOne();

    res.json({
      success: true,
      action: "DELETED",
      message: "Unused operator account deleted successfully.",
    });
  })
);

// Admin: list customers with search and pagination
router.get(
  "/customers",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const search = String(req.query.search || "").trim();
    const { page, limit, skip } = parsePagination(req.query, 20);

    const filter: Record<string, unknown> = { role: "CUSTOMER" };
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { email: { $regex: safeSearch, $options: "i" } },
        { phone: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const [customers, total] = await Promise.all([
      User.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: customers,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  })
);

export default router;
