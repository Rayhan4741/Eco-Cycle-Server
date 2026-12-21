import { Router } from "express";
import { Types } from "mongoose";
import { Notification } from "../models/Notification.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { AppError, asyncHandler } from "../utils/errors.js";

const router = Router();

router.get(
  "/",
  authenticate,
  asyncHandler(async (req, res) => {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit || 25)));
    const recipientId = new Types.ObjectId(req.user!.id);

    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipientId }).sort({ createdAt: -1 }).limit(limit).lean(),
      Notification.countDocuments({ recipientId, isRead: false }),
    ]);

    res.json({
      success: true,
      data: notifications,
      unreadCount,
    });
  })
);

router.patch(
  "/:id/read",
  authenticate,
  asyncHandler(async (req, res) => {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipientId: new Types.ObjectId(req.user!.id) },
      { $set: { isRead: true } },
      { new: true }
    );

    if (!notification) {
      throw new AppError("Notification not found.", 404, "NOTIFICATION_NOT_FOUND");
    }

    res.json({ success: true, data: notification });
  })
);

router.patch(
  "/read-all",
  authenticate,
  asyncHandler(async (req, res) => {
    await Notification.updateMany(
      { recipientId: new Types.ObjectId(req.user!.id), isRead: false },
      { $set: { isRead: true } }
    );
    res.json({ success: true, message: "All notifications marked as read." });
  })
);

export default router;
