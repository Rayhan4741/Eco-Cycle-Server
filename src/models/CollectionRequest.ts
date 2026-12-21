import mongoose, { Schema, Document, Types, Model } from "mongoose";

export type RequestStatus =
  | "REQUESTED"
  | "APPROVED"
  | "REJECTED"
  | "SCHEDULED"
  | "COLLECTED"
  | "AWAITING_PAYMENT"
  | "PAID"
  | "COMPLETED"
  | "CANCELLED";

export type PaymentStatus = "UNPAID" | "PENDING" | "PAID" | "FAILED";

export interface IRequestWasteItem {
  categoryId: Types.ObjectId;
  categoryName: string;
  unitPricePerKg: number;
  estimatedWeightKg: number;
  actualWeightKg?: number;
  description?: string;
  wasteImageUrl?: string;
}

export interface IStatusHistoryEntry {
  status: RequestStatus;
  note?: string;
  changedBy?: Types.ObjectId;
  changedAt: Date;
}

export interface ICollectionRequest extends Document {
  requestNumber: string;
  customerId: Types.ObjectId;
  customerSnapshot: {
    name: string;
    email: string;
    phone: string;
  };
  assignedOperatorId?: Types.ObjectId;
  operatorSnapshot?: {
    name: string;
    email: string;
    phone: string;
  };
  items: IRequestWasteItem[];
  estimatedWeightTotalKg: number;
  actualWeightTotalKg?: number;
  estimatedFee: number;
  finalFee?: number;
  pickupAddress: string;
  areaId: Types.ObjectId;
  areaName: string;
  city: string;
  preferredDate: Date;
  preferredTimeSlot: string;
  additionalInstructions?: string;
  confirmedPickupDate?: Date;
  confirmedTimeSlot?: string;
  collectionProofImage?: string;
  collectionNotes?: string;
  collectedAt?: Date;
  status: RequestStatus;
  paymentStatus: PaymentStatus;
  rejectionReason?: string;
  cancellationReason?: string;
  cancelledBy?: Types.ObjectId;
  statusHistory: IStatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const requestWasteItemSchema = new Schema<IRequestWasteItem>(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: "CollectionCategory", required: true },
    categoryName: { type: String, required: true },
    unitPricePerKg: { type: Number, required: true, min: 0 },
    estimatedWeightKg: { type: Number, required: true, min: 0.1 },
    actualWeightKg: { type: Number, min: 0.01 },
    description: { type: String, default: "" },
    wasteImageUrl: { type: String, default: "" },
  },
  { _id: true }
);

const statusHistorySchema = new Schema<IStatusHistoryEntry>(
  {
    status: {
      type: String,
      enum: [
        "REQUESTED",
        "APPROVED",
        "REJECTED",
        "SCHEDULED",
        "COLLECTED",
        "AWAITING_PAYMENT",
        "PAID",
        "COMPLETED",
        "CANCELLED",
      ],
      required: true,
    },
    note: { type: String, default: "" },
    changedBy: { type: Schema.Types.ObjectId, ref: "User" },
    changedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const collectionRequestSchema = new Schema<ICollectionRequest>(
  {
    requestNumber: { type: String, required: true, unique: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    customerSnapshot: {
      name: { type: String, required: true },
      email: { type: String, required: true },
      phone: { type: String, default: "" },
    },
    assignedOperatorId: { type: Schema.Types.ObjectId, ref: "User", index: true },
    operatorSnapshot: {
      name: { type: String },
      email: { type: String },
      phone: { type: String },
    },
    items: { type: [requestWasteItemSchema], required: true },
    estimatedWeightTotalKg: { type: Number, required: true, min: 0 },
    actualWeightTotalKg: { type: Number, min: 0 },
    estimatedFee: { type: Number, required: true, min: 0 },
    finalFee: { type: Number, min: 0 },
    pickupAddress: { type: String, required: true, trim: true },
    areaId: { type: Schema.Types.ObjectId, ref: "CollectionArea", required: true, index: true },
    areaName: { type: String, required: true },
    city: { type: String, required: true },
    preferredDate: { type: Date, required: true },
    preferredTimeSlot: { type: String, required: true },
    additionalInstructions: { type: String, default: "" },
    confirmedPickupDate: { type: Date },
    confirmedTimeSlot: { type: String },
    collectionProofImage: { type: String, default: "" },
    collectionNotes: { type: String, default: "" },
    collectedAt: { type: Date },
    status: {
      type: String,
      enum: [
        "REQUESTED",
        "APPROVED",
        "REJECTED",
        "SCHEDULED",
        "COLLECTED",
        "AWAITING_PAYMENT",
        "PAID",
        "COMPLETED",
        "CANCELLED",
      ],
      default: "REQUESTED",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ["UNPAID", "PENDING", "PAID", "FAILED"],
      default: "UNPAID",
      index: true,
    },
    rejectionReason: { type: String },
    cancellationReason: { type: String },
    cancelledBy: { type: Schema.Types.ObjectId, ref: "User" },
    statusHistory: { type: [statusHistorySchema], default: [] },
  },
  { timestamps: true }
);

export const CollectionRequest: Model<ICollectionRequest> =
  (mongoose.models.CollectionRequest as Model<ICollectionRequest>) ||
  mongoose.model<ICollectionRequest>("CollectionRequest", collectionRequestSchema);
