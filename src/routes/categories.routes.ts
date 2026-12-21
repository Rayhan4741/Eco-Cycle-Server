import { Router } from "express";
import { CollectionCategory } from "../models/CollectionCategory.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { authenticate, optionalAuthenticate, requireRole } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";
import { createCategorySchema, updateCategorySchema } from "../utils/validators.js";
import { slugify } from "../utils/requestNumber.js";
import { escapeRegex, parsePagination } from "../utils/queryHelpers.js";

const router = Router();

// Public: list active categories; Admin can pass ?includeInactive=true
router.get(
  "/",
  optionalAuthenticate,
  asyncHandler(async (req, res) => {
    const includeInactive =
      req.query.includeInactive === "true" && req.user?.role === "ADMIN";
    const search = String(req.query.search || "").trim();
    const sortBy = String(req.query.sortBy || "createdAt");
    const sortOrder = req.query.sortOrder === "asc" ? 1 : -1;
    const { page, limit, skip } = parsePagination(req.query, 50);

    const filter: Record<string, unknown> = {};
    if (!includeInactive) {
      filter.isActive = true;
    }
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: { $regex: safeSearch, $options: "i" } },
        { description: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const allowedSortFields = ["name", "pricePerKg", "createdAt", "isActive"];
    const sortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";

    const [categories, total] = await Promise.all([
      CollectionCategory.find(filter)
        .sort({ [sortField]: sortOrder })
        .skip(skip)
        .limit(limit)
        .lean(),
      CollectionCategory.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: categories,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  })
);

router.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const category = await CollectionCategory.findById(req.params.id).lean();
    if (!category) {
      throw new AppError("Waste category not found.", 404, "CATEGORY_NOT_FOUND");
    }
    res.json({ success: true, data: category });
  })
);

router.post(
  "/",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = createCategorySchema.parse(req.body);
    const slug = slugify(parsed.name);

    const existing = await CollectionCategory.findOne({
      $or: [{ name: new RegExp(`^${escapeRegex(parsed.name)}$`, "i") }, { slug }],
    });
    if (existing) {
      throw new AppError("A waste category with this name already exists.", 409, "DUPLICATE_CATEGORY");
    }

    const category = await CollectionCategory.create({
      ...parsed,
      slug,
    });

    res.status(201).json({
      success: true,
      message: "Waste category created successfully.",
      data: category,
    });
  })
);

router.patch(
  "/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = updateCategorySchema.parse(req.body);
    const category = await CollectionCategory.findById(req.params.id);
    if (!category) {
      throw new AppError("Waste category not found.", 404, "CATEGORY_NOT_FOUND");
    }

    if (parsed.name && parsed.name !== category.name) {
      category.name = parsed.name;
      category.slug = slugify(parsed.name);
    }
    if (parsed.description !== undefined) category.description = parsed.description;
    if (parsed.image !== undefined) category.image = parsed.image;
    if (parsed.pricePerKg !== undefined) category.pricePerKg = parsed.pricePerKg;
    if (parsed.acceptedExamples !== undefined) category.acceptedExamples = parsed.acceptedExamples;
    if (parsed.isActive !== undefined) category.isActive = parsed.isActive;

    await category.save();

    res.json({
      success: true,
      message: "Waste category updated successfully.",
      data: category,
    });
  })
);

router.delete(
  "/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const category = await CollectionCategory.findById(req.params.id);
    if (!category) {
      throw new AppError("Waste category not found.", 404, "CATEGORY_NOT_FOUND");
    }

    const usedCount = await CollectionRequest.countDocuments({
      "items.categoryId": category._id,
    });

    if (usedCount > 0) {
      category.isActive = false;
      await category.save();
      return res.json({
        success: true,
        action: "DEACTIVATED",
        message:
          "Category is referenced by existing collection requests, so it has been deactivated instead of deleted to preserve historical records.",
        data: category,
      });
    }

    await category.deleteOne();
    res.json({
      success: true,
      action: "DELETED",
      message: "Unused waste category deleted successfully.",
    });
  })
);

export default router;
