import { Router } from "express";
import { CollectionArea } from "../models/CollectionArea.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { authenticate, optionalAuthenticate, requireRole } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";
import { createAreaSchema, updateAreaSchema } from "../utils/validators.js";
import { escapeRegex, parsePagination } from "../utils/queryHelpers.js";

const router = Router();

router.get(
  "/",
  optionalAuthenticate,
  asyncHandler(async (req, res) => {
    const includeInactive =
      req.query.includeInactive === "true" && req.user?.role === "ADMIN";
    const search = String(req.query.search || "").trim();
    const sortBy = String(req.query.sortBy || "name");
    const sortOrder = req.query.sortOrder === "desc" ? -1 : 1;
    const { page, limit, skip } = parsePagination(req.query, 50);

    const filter: Record<string, unknown> = {};
    if (!includeInactive) {
      filter.isActive = true;
    }
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { city: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const allowedSortFields = ["name", "city", "createdAt", "isActive"];
    const sortField = allowedSortFields.includes(sortBy) ? sortBy : "name";

    const [areas, total] = await Promise.all([
      CollectionArea.find(filter)
        .sort({ [sortField]: sortOrder })
        .skip(skip)
        .limit(limit)
        .lean(),
      CollectionArea.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: areas,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  })
);

router.post(
  "/",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = createAreaSchema.parse(req.body);
    const area = await CollectionArea.create(parsed);
    res.status(201).json({
      success: true,
      message: "Collection area created successfully.",
      data: area,
    });
  })
);

router.patch(
  "/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = updateAreaSchema.parse(req.body);
    const area = await CollectionArea.findByIdAndUpdate(req.params.id, parsed, {
      new: true,
      runValidators: true,
    });
    if (!area) {
      throw new AppError("Collection area not found.", 404, "AREA_NOT_FOUND");
    }
    res.json({
      success: true,
      message: "Collection area updated successfully.",
      data: area,
    });
  })
);

router.delete(
  "/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const area = await CollectionArea.findById(req.params.id);
    if (!area) {
      throw new AppError("Collection area not found.", 404, "AREA_NOT_FOUND");
    }

    const usedCount = await CollectionRequest.countDocuments({ areaId: area._id });
    if (usedCount > 0) {
      area.isActive = false;
      await area.save();
      return res.json({
        success: true,
        action: "DEACTIVATED",
        message:
          "Area is referenced by existing collection requests, so it has been deactivated instead of deleted.",
        data: area,
      });
    }

    await area.deleteOne();
    res.json({
      success: true,
      action: "DELETED",
      message: "Unused collection area deleted successfully.",
    });
  })
);

export default router;
