import mongoose, { Schema, Document, Types, Model } from "mongoose";

export type TransactionStatus = "PENDING" | "PAID" | "FAILED" | "CANCELLED";

export interface IPaymentTransaction extends Document {
  requestId: Types.ObjectId;
  requestNumber: string;
  customerId: Types.ObjectId;
  transactionId: string;
  gateway: "SSLCOMMERZ";
  amount: number;
  currency: string;
  paymentMethod?: string;
  status: TransactionStatus;
  valId?: string;
  bankTranId?: string;
  cardType?: string;
  gatewayResponse?: Record<string, unknown>;
  verifiedAt?: Date;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const paymentTransactionSchema = new Schema<IPaymentTransaction>(
  {
    requestId: { type: Schema.Types.ObjectId, ref: "CollectionRequest", required: true, index: true },
    requestNumber: { type: String, required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    transactionId: { type: String, required: true, unique: true, index: true },
    gateway: { type: String, enum: ["SSLCOMMERZ"], default: "SSLCOMMERZ" },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "BDT" },
    paymentMethod: { type: String, default: "SSLCommerz" },
    status: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED", "CANCELLED"],
      default: "PENDING",
      index: true,
    },
    valId: { type: String },
    bankTranId: { type: String },
    cardType: { type: String },
    gatewayResponse: { type: Schema.Types.Mixed },
    verifiedAt: { type: Date },
    paidAt: { type: Date },
  },
  { timestamps: true }
);

// Prevent multiple PAID transactions for the same collection request at DB level
paymentTransactionSchema.index(
  { requestId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "PAID" } }
);

export const PaymentTransaction: Model<IPaymentTransaction> =
  (mongoose.models.PaymentTransaction as Model<IPaymentTransaction>) ||
  mongoose.model<IPaymentTransaction>("PaymentTransaction", paymentTransactionSchema);
