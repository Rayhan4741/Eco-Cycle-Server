import mongoose, { Schema, Document, Types, Model } from "mongoose";

export type ProcessingStatus = "PENDING" | "PROCESSED";

export interface IRecyclingRecord extends Document {
  requestId: Types.ObjectId;
  requestNumber: string;
  operatorId: Types.ObjectId;
  categoryId: Types.ObjectId;
  categoryName: string;
  actualWeightKg: number;
  recyclableWeightKg: number;
  nonRecyclableWeightKg: number;
  recyclingCenterId?: Types.ObjectId;
  recyclingCenterName?: string;
  processingNotes?: string;
  processingStatus: ProcessingStatus;
  processedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const recyclingRecordSchema = new Schema<IRecyclingRecord>(
  {
    requestId: { type: Schema.Types.ObjectId, ref: "CollectionRequest", required: true, index: true },
    requestNumber: { type: String, required: true, index: true },
    operatorId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: "CollectionCategory", required: true, index: true },
    categoryName: { type: String, required: true },
    actualWeightKg: { type: Number, required: true, min: 0.01 },
    recyclableWeightKg: { type: Number, required: true, min: 0 },
    nonRecyclableWeightKg: { type: Number, required: true, min: 0 },
    recyclingCenterId: { type: Schema.Types.ObjectId, ref: "RecyclingCenter", index: true },
    recyclingCenterName: { type: String, default: "" },
    processingNotes: { type: String, default: "" },
    processingStatus: {
      type: String,
      enum: ["PENDING", "PROCESSED"],
      default: "PENDING",
      index: true,
    },
    processedAt: { type: Date },
  },
  { timestamps: true }
);

recyclingRecordSchema.index({ requestId: 1, categoryId: 1 }, { unique: true });

export const RecyclingRecord: Model<IRecyclingRecord> =
  (mongoose.models.RecyclingRecord as Model<IRecyclingRecord>) ||
  mongoose.model<IRecyclingRecord>("RecyclingRecord", recyclingRecordSchema);
