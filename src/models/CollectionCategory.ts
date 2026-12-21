import mongoose, { Schema, Document, Model } from "mongoose";

export interface ICollectionCategory extends Document {
  name: string;
  slug: string;
  description: string;
  image: string;
  pricePerKg: number;
  acceptedExamples: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const collectionCategorySchema = new Schema<ICollectionCategory>(
  {
    name: { type: String, required: true, unique: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    description: { type: String, required: true, trim: true },
    image: { type: String, required: true, trim: true },
    pricePerKg: { type: Number, required: true, min: 0 },
    acceptedExamples: { type: [String], default: [] },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const CollectionCategory: Model<ICollectionCategory> =
  (mongoose.models.CollectionCategory as Model<ICollectionCategory>) ||
  mongoose.model<ICollectionCategory>("CollectionCategory", collectionCategorySchema);
