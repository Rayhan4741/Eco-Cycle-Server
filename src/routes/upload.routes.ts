import { Router } from "express";
import multer from "multer";
import { authenticate } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";
import { uploadImageBuffer } from "../services/cloudinary.service.js";

const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/jpg"]);
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      return cb(
        new AppError(
          "Unsupported file type. Only JPEG, PNG, and WEBP images are allowed.",
          400,
          "INVALID_FILE_TYPE"
        )
      );
    }
    cb(null, true);
  },
});

const router = Router();

router.post(
  "/image",
  authenticate,
  upload.single("image"),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new AppError("No image file provided.", 400, "MISSING_FILE");
    }

    const folder = String(req.body?.folder || "ecocycle/uploads")
      .replace(/[^a-zA-Z0-9/_-]/g, "")
      .slice(0, 60);

    const uploaded = await uploadImageBuffer(req.file.buffer, folder || "ecocycle/uploads");

    res.status(201).json({
      success: true,
      message: "Image uploaded successfully.",
      data: uploaded,
    });
  })
);

export default router;
