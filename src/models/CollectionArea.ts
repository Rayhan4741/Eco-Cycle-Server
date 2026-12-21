import mongoose, { Schema, Document, Model } from "mongoose";

export interface ICollectionArea extends Document {
  name: string;
  city: string;
  description: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const collectionAreaSchema = new Schema<ICollectionArea>(
  {
    name: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

collectionAreaSchema.index({ name: 1, city: 1 }, { unique: true });

export const CollectionArea: Model<ICollectionArea> =
  (mongoose.models.CollectionArea as Model<ICollectionArea>) ||
  mongoose.model<ICollectionArea>("CollectionArea", collectionAreaSchema);
