import dotenv from "dotenv";

dotenv.config({ override: true });

export const env = {
  PORT: Number(process.env.PORT || 5000),
  NODE_ENV: process.env.NODE_ENV || "development",
  CLIENT_URL: process.env.CLIENT_URL || "http://localhost:3000",
  MONGODB_URI: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/ecocycle",
  BETTER_AUTH_SECRET:
    process.env.BETTER_AUTH_SECRET || "ecocycle-dev-secret-change-me-in-production-32chars",
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL || "http://localhost:5000",
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || "",
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || "",
  ADMIN_NAME: process.env.ADMIN_NAME || "System Administrator",
  ADMIN_EMAIL: process.env.ADMIN_EMAIL || "admin@ecocycle.com",
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || "Admin@123456",
  ADMIN_PHONE: process.env.ADMIN_PHONE || "+8801700000001",
  SSLCOMMERZ_STORE_ID: process.env.SSLCOMMERZ_STORE_ID || "",
  SSLCOMMERZ_STORE_PASSWORD: process.env.SSLCOMMERZ_STORE_PASSWORD || "",
  SSLCOMMERZ_IS_LIVE:
    process.env.SSLCOMMERZ_IS_LIVE === "true" &&
    process.env.SSLCOMMERZ_IS_SANDBOX !== "true",
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
  GEMINI_MODEL: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || "",
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || "",
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || "",
};
