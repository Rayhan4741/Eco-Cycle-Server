import mongoose, { Schema, Document, Types, Model } from "mongoose";

export type NotificationType =
  | "NEW_REQUEST"
  | "REQUEST_APPROVED"
  | "REQUEST_REJECTED"
  | "REQUEST_CANCELLED"
  | "OPERATOR_ASSIGNED"
  | "PICKUP_SCHEDULED"
  | "WASTE_COLLECTED"
  | "AWAITING_PAYMENT"
  | "PAYMENT_COMPLETED"
  | "RECYCLING_COMPLETED"
  | "SYSTEM";

export interface INotification extends Document {
  recipientId: Types.ObjectId;
  title: string;
  message: string;
  type: NotificationType;
  relatedRequestId?: Types.ObjectId;
  isRead: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    recipientId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    type: {
      type: String,
      enum: [
        "NEW_REQUEST",
        "REQUEST_APPROVED",
        "REQUEST_REJECTED",
        "REQUEST_CANCELLED",
        "OPERATOR_ASSIGNED",
        "PICKUP_SCHEDULED",
        "WASTE_COLLECTED",
        "AWAITING_PAYMENT",
        "PAYMENT_COMPLETED",
        "RECYCLING_COMPLETED",
        "SYSTEM",
      ],
      default: "SYSTEM",
    },
    relatedRequestId: { type: Schema.Types.ObjectId, ref: "CollectionRequest" },
    isRead: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

export const Notification: Model<INotification> =
  (mongoose.models.Notification as Model<INotification>) ||
  mongoose.model<INotification>("Notification", notificationSchema);
