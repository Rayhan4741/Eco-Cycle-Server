import mongoose, { Schema, Document, Model } from "mongoose";

export interface IRecyclingCenter extends Document {
  name: string;
  address: string;
  city: string;
  contactPhone: string;
  acceptedTypes: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const recyclingCenterSchema = new Schema<IRecyclingCenter>(
  {
    name: { type: String, required: true, unique: true, trim: true },
    address: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    contactPhone: { type: String, default: "", trim: true },
    acceptedTypes: { type: [String], default: [] },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const RecyclingCenter: Model<IRecyclingCenter> =
  (mongoose.models.RecyclingCenter as Model<IRecyclingCenter>) ||
  mongoose.model<IRecyclingCenter>("RecyclingCenter", recyclingCenterSchema);
