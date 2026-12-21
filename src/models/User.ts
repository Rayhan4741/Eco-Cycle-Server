import mongoose, { Schema, Document, Model } from "mongoose";

export type UserRole = "ADMIN" | "OPERATOR" | "CUSTOMER";

export interface IUser extends Document {
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string;
  phone?: string;
  address?: string;
  role: UserRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    emailVerified: { type: Boolean, default: false },
    image: { type: String, default: "" },
    phone: { type: String, default: "", trim: true },
    address: { type: String, default: "", trim: true },
    role: {
      type: String,
      enum: ["ADMIN", "OPERATOR", "CUSTOMER"],
      default: "CUSTOMER",
      index: true,
    },
    isActive: { type: Boolean, default: true, index: true },
  },
  {
    collection: "user",
    timestamps: true,
  }
);

export const User: Model<IUser> =
  (mongoose.models.User as Model<IUser>) || mongoose.model<IUser>("User", userSchema);
