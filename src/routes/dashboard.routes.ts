import { Router } from "express";
import { Types } from "mongoose";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { RecyclingRecord } from "../models/RecyclingRecord.js";
import { User } from "../models/User.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../utils/errors.js";

const router = Router();

// Customer Dashboard Overview (strictly scoped to authenticated Customer)
router.get(
  "/customer",
  authenticate,
  requireRole("CUSTOMER"),
  asyncHandler(async (req, res) => {
    const customerId = new Types.ObjectId(req.user!.id);

    const [summaryAgg, paidAgg, statusDist, recentRequests] = await Promise.all([
      CollectionRequest.aggregate([
        { $match: { customerId } },
        {
          $group: {
            _id: null,
            totalRequests: { $sum: 1 },
            pendingRequests: {
              $sum: {
                $cond: [{ $in: ["$status", ["REQUESTED", "APPROVED"]] }, 1, 0],
              },
            },
            scheduledPickups: {
              $sum: { $cond: [{ $eq: ["$status", "SCHEDULED"] }, 1, 0] },
            },
            completedCollections: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
            awaitingPayment: {
              $sum: { $cond: [{ $eq: ["$status", "AWAITING_PAYMENT"] }, 1, 0] },
            },
            totalWasteCollectedKg: {
              $sum: {
                $cond: [
                  { $not: [{ $in: ["$status", ["CANCELLED", "REJECTED"]] }] },
                  { $ifNull: ["$actualWeightTotalKg", 0] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      PaymentTransaction.aggregate([
        { $match: { customerId, status: "PAID" } },
        {
          $group: {
            _id: null,
            totalAmountPaid: { $sum: "$amount" },
          },
        },
      ]),
      CollectionRequest.aggregate([
        { $match: { customerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
      ]),
      CollectionRequest.find({ customerId }).sort({ createdAt: -1 }).limit(6).lean(),
    ]);

    const s = summaryAgg[0] || {
      totalRequests: 0,
      pendingRequests: 0,
      scheduledPickups: 0,
      completedCollections: 0,
      awaitingPayment: 0,
      totalWasteCollectedKg: 0,
    };

    res.json({
      success: true,
      data: {
        summary: {
          totalRequests: s.totalRequests,
          pendingRequests: s.pendingRequests,
          scheduledPickups: s.scheduledPickups,
          completedCollections: s.completedCollections,
          awaitingPayment: s.awaitingPayment,
          totalWasteCollectedKg: Number((s.totalWasteCollectedKg || 0).toFixed(2)),
          totalAmountPaid: Number((paidAgg[0]?.totalAmountPaid || 0).toFixed(2)),
        },
        statusDistribution: statusDist,
        recentRequests,
      },
    });
  })
);

// Operator Dashboard Overview (strictly scoped to authenticated Operator)
router.get(
  "/operator",
  authenticate,
  requireRole("OPERATOR"),
  asyncHandler(async (req, res) => {
    const operatorId = new Types.ObjectId(req.user!.id);

    const [summaryAgg, categoryDist, monthlyStats, recentAssigned] = await Promise.all([
      CollectionRequest.aggregate([
        { $match: { assignedOperatorId: operatorId } },
        {
          $group: {
            _id: null,
            totalAssigned: { $sum: 1 },
            newAssigned: {
              $sum: { $cond: [{ $eq: ["$status", "APPROVED"] }, 1, 0] },
            },
            scheduledPickups: {
              $sum: { $cond: [{ $eq: ["$status", "SCHEDULED"] }, 1, 0] },
            },
            collectedRequests: {
              $sum: {
                $cond: [
                  { $in: ["$status", ["COLLECTED", "AWAITING_PAYMENT", "PAID"]] },
                  1,
                  0,
                ],
              },
            },
            completedRequests: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
            totalCollectedWeightKg: {
              $sum: {
                $cond: [
                  { $not: [{ $in: ["$status", ["CANCELLED", "REJECTED"]] }] },
                  { $ifNull: ["$actualWeightTotalKg", 0] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      CollectionRequest.aggregate([
        {
          $match: {
            assignedOperatorId: operatorId,
            status: { $nin: ["CANCELLED", "REJECTED"] },
            actualWeightTotalKg: { $gt: 0 },
          },
        },
        { $unwind: "$items" },
        {
          $group: {
            _id: "$items.categoryName",
            totalWeightKg: { $sum: { $ifNull: ["$items.actualWeightKg", 0] } },
            count: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            category: "$_id",
            totalWeightKg: { $round: ["$totalWeightKg", 2] },
            count: 1,
          },
        },
        { $sort: { totalWeightKg: -1 } },
      ]),
      CollectionRequest.aggregate([
        { $match: { assignedOperatorId: operatorId } },
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
            },
            requests: { $sum: 1 },
            collectedWeightKg: { $sum: { $ifNull: ["$actualWeightTotalKg", 0] } },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
        { $limit: 12 },
        {
          $project: {
            _id: 0,
            month: {
              $concat: [
                { $toString: "$_id.year" },
                "-",
                {
                  $cond: [
                    { $lt: ["$_id.month", 10] },
                    { $concat: ["0", { $toString: "$_id.month" }] },
                    { $toString: "$_id.month" },
                  ],
                },
              ],
            },
            requests: 1,
            collectedWeightKg: { $round: ["$collectedWeightKg", 2] },
          },
        },
      ]),
      CollectionRequest.find({ assignedOperatorId: operatorId })
        .sort({ updatedAt: -1 })
        .limit(6)
        .lean(),
    ]);

    const s = summaryAgg[0] || {
      totalAssigned: 0,
      newAssigned: 0,
      scheduledPickups: 0,
      collectedRequests: 0,
      completedRequests: 0,
      totalCollectedWeightKg: 0,
    };

    res.json({
      success: true,
      data: {
        summary: {
          totalAssigned: s.totalAssigned,
          newAssigned: s.newAssigned,
          scheduledPickups: s.scheduledPickups,
          collectedRequests: s.collectedRequests,
          completedRequests: s.completedRequests,
          totalCollectedWeightKg: Number((s.totalCollectedWeightKg || 0).toFixed(2)),
        },
        categoryDistribution: categoryDist,
        monthlyStats,
        recentAssigned,
      },
    });
  })
);

// Admin Dashboard Overview & Challenge 3 Advanced MongoDB Aggregations
router.get(
  "/admin",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (_req, res) => {
    const [
      totalCustomers,
      totalOperators,
      requestSummaryAgg,
      revenueAgg,
      recyclingTotalsAgg,
      wasteByCategory,
      monthlyCollections,
      monthlyRevenue,
      areaStats,
      recyclingCenterPerformance,
      statusDistribution,
    ] = await Promise.all([
      User.countDocuments({ role: "CUSTOMER" }),
      User.countDocuments({ role: "OPERATOR" }),
      CollectionRequest.aggregate([
        {
          $group: {
            _id: null,
            totalRequests: { $sum: 1 },
            pendingRequests: {
              $sum: { $cond: [{ $eq: ["$status", "REQUESTED"] }, 1, 0] },
            },
            scheduledPickups: {
              $sum: { $cond: [{ $eq: ["$status", "SCHEDULED"] }, 1, 0] },
            },
            completedRequests: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
            totalWasteCollectedKg: {
              $sum: {
                $cond: [
                  { $not: [{ $in: ["$status", ["CANCELLED", "REJECTED"]] }] },
                  { $ifNull: ["$actualWeightTotalKg", 0] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      PaymentTransaction.aggregate([
        { $match: { status: "PAID" } },
        { $group: { _id: null, totalRevenue: { $sum: "$amount" } } },
      ]),
      // Aggregation 2: Total recyclable and non-recyclable waste (PROCESSED only)
      RecyclingRecord.aggregate([
        { $match: { processingStatus: "PROCESSED" } },
        {
          $group: {
            _id: null,
            totalRecyclableKg: { $sum: "$recyclableWeightKg" },
            totalNonRecyclableKg: { $sum: "$nonRecyclableWeightKg" },
            totalProcessedKg: { $sum: "$actualWeightKg" },
          },
        },
      ]),
      // Aggregation 1: Total collected waste by category (excluding cancelled/rejected)
      CollectionRequest.aggregate([
        {
          $match: {
            status: { $nin: ["CANCELLED", "REJECTED"] },
            actualWeightTotalKg: { $gt: 0 },
          },
        },
        { $unwind: "$items" },
        {
          $group: {
            _id: "$items.categoryName",
            totalWeightKg: { $sum: { $ifNull: ["$items.actualWeightKg", 0] } },
            requestCount: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            category: "$_id",
            totalWeightKg: { $round: ["$totalWeightKg", 2] },
            requestCount: 1,
          },
        },
        { $sort: { totalWeightKg: -1 } },
      ]),
      // Aggregation 3: Monthly waste collection statistics
      CollectionRequest.aggregate([
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
            },
            totalRequests: { $sum: 1 },
            completedRequests: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
            collectedWeightKg: { $sum: { $ifNull: ["$actualWeightTotalKg", 0] } },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
        { $limit: 12 },
        {
          $project: {
            _id: 0,
            month: {
              $concat: [
                { $toString: "$_id.year" },
                "-",
                {
                  $cond: [
                    { $lt: ["$_id.month", 10] },
                    { $concat: ["0", { $toString: "$_id.month" }] },
                    { $toString: "$_id.month" },
                  ],
                },
              ],
            },
            totalRequests: 1,
            completedRequests: 1,
            collectedWeightKg: { $round: ["$collectedWeightKg", 2] },
          },
        },
      ]),
      // Aggregation 4: Monthly revenue
      PaymentTransaction.aggregate([
        { $match: { status: "PAID" } },
        {
          $group: {
            _id: {
              year: { $year: { $ifNull: ["$paidAt", "$createdAt"] } },
              month: { $month: { $ifNull: ["$paidAt", "$createdAt"] } },
            },
            revenue: { $sum: "$amount" },
            transactions: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
        { $limit: 12 },
        {
          $project: {
            _id: 0,
            month: {
              $concat: [
                { $toString: "$_id.year" },
                "-",
                {
                  $cond: [
                    { $lt: ["$_id.month", 10] },
                    { $concat: ["0", { $toString: "$_id.month" }] },
                    { $toString: "$_id.month" },
                  ],
                },
              ],
            },
            revenue: { $round: ["$revenue", 2] },
            transactions: 1,
          },
        },
      ]),
      // Aggregation 5: Area-wise collection statistics
      CollectionRequest.aggregate([
        {
          $group: {
            _id: { areaName: "$areaName", city: "$city" },
            totalRequests: { $sum: 1 },
            collectedWeightKg: { $sum: { $ifNull: ["$actualWeightTotalKg", 0] } },
          },
        },
        {
          $project: {
            _id: 0,
            area: "$_id.areaName",
            city: "$_id.city",
            totalRequests: 1,
            collectedWeightKg: { $round: ["$collectedWeightKg", 2] },
          },
        },
        { $sort: { totalRequests: -1 } },
        { $limit: 10 },
      ]),
      // Aggregation 6: Recycling center performance (PROCESSED only)
      RecyclingRecord.aggregate([
        { $match: { processingStatus: "PROCESSED", recyclingCenterName: { $ne: "" } } },
        {
          $group: {
            _id: "$recyclingCenterName",
            totalProcessedKg: { $sum: "$actualWeightKg" },
            recyclableKg: { $sum: "$recyclableWeightKg" },
            nonRecyclableKg: { $sum: "$nonRecyclableWeightKg" },
            recordsCount: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            centerName: "$_id",
            totalProcessedKg: { $round: ["$totalProcessedKg", 2] },
            recyclableKg: { $round: ["$recyclableKg", 2] },
            nonRecyclableKg: { $round: ["$nonRecyclableKg", 2] },
            recordsCount: 1,
            recyclingRate: {
              $cond: [
                { $gt: ["$totalProcessedKg", 0] },
                {
                  $round: [
                    { $multiply: [{ $divide: ["$recyclableKg", "$totalProcessedKg"] }, 100] },
                    1,
                  ],
                },
                0,
              ],
            },
          },
        },
        { $sort: { totalProcessedKg: -1 } },
      ]),
      // Aggregation 7: Collection request status distribution
      CollectionRequest.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
        { $sort: { count: -1 } },
      ]),
    ]);

    const rs = requestSummaryAgg[0] || {
      totalRequests: 0,
      pendingRequests: 0,
      scheduledPickups: 0,
      completedRequests: 0,
      totalWasteCollectedKg: 0,
    };

    const rt = recyclingTotalsAgg[0] || {
      totalRecyclableKg: 0,
      totalNonRecyclableKg: 0,
      totalProcessedKg: 0,
    };

    res.json({
      success: true,
      data: {
        summary: {
          totalCustomers,
          totalOperators,
          totalRequests: rs.totalRequests,
          pendingRequests: rs.pendingRequests,
          scheduledPickups: rs.scheduledPickups,
          completedRequests: rs.completedRequests,
          totalWasteCollectedKg: Number((rs.totalWasteCollectedKg || 0).toFixed(2)),
          totalRecycledWasteKg: Number((rt.totalRecyclableKg || 0).toFixed(2)),
          totalNonRecycledWasteKg: Number((rt.totalNonRecyclableKg || 0).toFixed(2)),
          totalRevenue: Number((revenueAgg[0]?.totalRevenue || 0).toFixed(2)),
        },
        charts: {
          wasteByCategory,
          recycledVsNonRecycled: [
            { name: "Recyclable", value: Number((rt.totalRecyclableKg || 0).toFixed(2)) },
            { name: "Non-Recyclable", value: Number((rt.totalNonRecyclableKg || 0).toFixed(2)) },
          ],
          monthlyCollections,
          monthlyRevenue,
          areaStats,
          recyclingCenterPerformance,
          statusDistribution,
        },
      },
    });
  })
);

export default router;
