import { Router } from "express";
import { RecyclingCenter } from "../models/RecyclingCenter.js";
import { RecyclingRecord } from "../models/RecyclingRecord.js";
import { authenticate, requireRole } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";
import {
  createRecyclingCenterSchema,
  updateRecyclingCenterSchema,
} from "../utils/validators.js";

const router = Router();

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const includeInactive = req.query.includeInactive === "true";
    const filter: Record<string, unknown> = includeInactive ? {} : { isActive: true };
    const centers = await RecyclingCenter.find(filter).sort({ name: 1 }).lean();
    res.json({ success: true, data: centers });
  })
);

router.post(
  "/",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = createRecyclingCenterSchema.parse(req.body);
    const center = await RecyclingCenter.create(parsed);
    res.status(201).json({
      success: true,
      message: "Recycling center created successfully.",
      data: center,
    });
  })
);

router.patch(
  "/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const parsed = updateRecyclingCenterSchema.parse(req.body);
    const center = await RecyclingCenter.findByIdAndUpdate(req.params.id, parsed, {
      new: true,
      runValidators: true,
    });
    if (!center) {
      throw new AppError("Recycling center not found.", 404, "CENTER_NOT_FOUND");
    }
    res.json({
      success: true,
      message: "Recycling center updated successfully.",
      data: center,
    });
  })
);

router.delete(
  "/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncHandler(async (req, res) => {
    const center = await RecyclingCenter.findById(req.params.id);
    if (!center) {
      throw new AppError("Recycling center not found.", 404, "CENTER_NOT_FOUND");
    }

    const usedCount = await RecyclingRecord.countDocuments({ recyclingCenterId: center._id });
    if (usedCount > 0) {
      center.isActive = false;
      await center.save();
      return res.json({
        success: true,
        action: "DEACTIVATED",
        message: "Recycling center has historical records and has been deactivated.",
        data: center,
      });
    }

    await center.deleteOne();
    res.json({
      success: true,
      action: "DELETED",
      message: "Recycling center deleted successfully.",
    });
  })
);

export default router;
