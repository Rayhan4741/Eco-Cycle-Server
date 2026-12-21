import express from "express";
import cors from "cors";
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";
import { env } from "./config/env.js";
import { getAuth } from "./config/auth.js";
import { errorHandler } from "./utils/errors.js";

import categoriesRoutes from "./routes/categories.routes.js";
import areasRoutes from "./routes/areas.routes.js";
import recyclingCentersRoutes from "./routes/recyclingCenters.routes.js";
import usersRoutes from "./routes/users.routes.js";
import requestsRoutes from "./routes/requests.routes.js";
import recyclingRoutes from "./routes/recycling.routes.js";
import paymentsRoutes from "./routes/payments.routes.js";
import notificationsRoutes from "./routes/notifications.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import uploadRoutes from "./routes/upload.routes.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  app.use(
    cors({
      origin: [env.CLIENT_URL, "http://localhost:3000", "http://127.0.0.1:3000"],
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  );

  // Better Auth MUST be mounted before express.json() so it can read raw streams
  const auth = getAuth();
  app.all("/api/auth/*", toNodeHandler(auth));

  // Body parsers (urlencoded needed for SSLCommerz form POST callbacks)
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true }));

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({
      success: true,
      service: "EcoCycle Smart Waste Collection & Recycling API",
      timestamp: new Date().toISOString(),
    });
  });

  // Feature API routes
  app.use("/api/categories", categoriesRoutes);
  app.use("/api/areas", areasRoutes);
  app.use("/api/recycling-centers", recyclingCentersRoutes);
  app.use("/api/users", usersRoutes);
  app.use("/api/requests", requestsRoutes);
  app.use("/api/recycling", recyclingRoutes);
  app.use("/api/payments", paymentsRoutes);
  app.use("/api/notifications", notificationsRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.use("/api/ai", aiRoutes);
  app.use("/api/upload", uploadRoutes);

  // 404 handler for unknown API routes
  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      message: "API endpoint not found.",
      code: "NOT_FOUND",
    });
  });

  // Centralized error handler
  app.use(errorHandler);

  return app;
}
