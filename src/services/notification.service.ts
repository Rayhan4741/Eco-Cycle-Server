import { Types } from "mongoose";
import { Notification, NotificationType } from "../models/Notification.js";
import { User } from "../models/User.js";

export async function createNotification(params: {
  recipientId: string | Types.ObjectId;
  title: string;
  message: string;
  type: NotificationType;
  relatedRequestId?: string | Types.ObjectId;
}) {
  return Notification.create({
    recipientId: new Types.ObjectId(params.recipientId.toString()),
    title: params.title,
    message: params.message,
    type: params.type,
    relatedRequestId: params.relatedRequestId
      ? new Types.ObjectId(params.relatedRequestId.toString())
      : undefined,
    isRead: false,
  });
}

export async function notifyAllAdmins(params: {
  title: string;
  message: string;
  type: NotificationType;
  relatedRequestId?: string | Types.ObjectId;
}) {
  const admins = await User.find({ role: "ADMIN", isActive: true }).select("_id").lean();
  if (!admins.length) return [];

  const docs = admins.map((admin) => ({
    recipientId: admin._id,
    title: params.title,
    message: params.message,
    type: params.type,
    relatedRequestId: params.relatedRequestId
      ? new Types.ObjectId(params.relatedRequestId.toString())
      : undefined,
    isRead: false,
  }));

  return Notification.insertMany(docs);
}
