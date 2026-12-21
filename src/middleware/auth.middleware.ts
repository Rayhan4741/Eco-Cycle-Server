import { Request, Response, NextFunction } from "express";
import { createLocalJWKSet, jwtVerify, JSONWebKeySet } from "jose";
import { getAuth } from "../config/auth.js";
import { env } from "../config/env.js";
import { User, UserRole } from "../models/User.js";
import { AppError } from "../utils/errors.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phone?: string;
  address?: string;
  image?: string;
  isActive: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

let cachedJwks: ReturnType<typeof createLocalJWKSet> | null = null;
let cachedJwksAt = 0;
const JWKS_TTL_MS = 5 * 60 * 1000;

async function getLocalJwks(forceRefresh = false) {
  const now = Date.now();
  if (!cachedJwks || forceRefresh || now - cachedJwksAt > JWKS_TTL_MS) {
    const auth = getAuth();
    const jwksData = (await auth.api.getJwks()) as JSONWebKeySet;
    cachedJwks = createLocalJWKSet(jwksData);
    cachedJwksAt = now;
  }
  return cachedJwks;
}

async function verifyJwtToken(token: string) {
  try {
    const jwks = await getLocalJwks(false);
    return await jwtVerify(token, jwks, {
      issuer: env.BETTER_AUTH_URL,
      audience: env.BETTER_AUTH_URL,
    });
  } catch (err: unknown) {
    // Retry once with refreshed JWKS in case of key rotation or first-time key creation
    const code = (err as { code?: string })?.code;
    if (code === "ERR_JWKS_NO_MATCHING_KEY" || code === "ERR_JWS_SIGNATURE_VERIFICATION_FAILED") {
      const jwks = await getLocalJwks(true);
      return await jwtVerify(token, jwks, {
        issuer: env.BETTER_AUTH_URL,
        audience: env.BETTER_AUTH_URL,
      });
    }
    throw err;
  }
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new AppError("Authentication required. Missing Bearer token.", 401, "UNAUTHORIZED");
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError("Authentication required. Empty Bearer token.", 401, "UNAUTHORIZED");
    }

    let payload: Record<string, unknown>;
    try {
      const verified = await verifyJwtToken(token);
      payload = verified.payload as Record<string, unknown>;
    } catch {
      throw new AppError("Invalid or expired authentication token.", 401, "INVALID_TOKEN");
    }

    const userId = String(payload.sub || payload.id || "");
    if (!userId) {
      throw new AppError("Invalid token payload.", 401, "INVALID_TOKEN");
    }

    // Always resolve authoritative user state and role from MongoDB
    const dbUser = await User.findById(userId).lean();
    if (!dbUser) {
      throw new AppError("Authenticated user account not found.", 401, "USER_NOT_FOUND");
    }

    if (dbUser.isActive === false) {
      throw new AppError(
        "Your account has been deactivated. Please contact an administrator.",
        403,
        "ACCOUNT_DEACTIVATED"
      );
    }

    req.user = {
      id: dbUser._id.toString(),
      email: dbUser.email,
      name: dbUser.name,
      role: (dbUser.role as UserRole) || "CUSTOMER",
      phone: dbUser.phone || "",
      address: dbUser.address || "",
      image: dbUser.image || "",
      isActive: true,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuthenticate(req: Request, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next();
  }
  try {
    const token = authHeader.slice(7).trim();
    if (!token) return next();
    const verified = await verifyJwtToken(token);
    const payload = verified.payload as Record<string, unknown>;
    const userId = String(payload.sub || payload.id || "");
    if (!userId) return next();

    const dbUser = await User.findById(userId).lean();
    if (!dbUser || dbUser.isActive === false) return next();

    req.user = {
      id: dbUser._id.toString(),
      email: dbUser.email,
      name: dbUser.name,
      role: (dbUser.role as UserRole) || "CUSTOMER",
      phone: dbUser.phone || "",
      address: dbUser.address || "",
      image: dbUser.image || "",
      isActive: true,
    };
  } catch {
    // Invalid/expired optional token is ignored on public routes
  }
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError("Authentication required.", 401, "UNAUTHORIZED"));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          `Access denied. Required role: ${allowedRoles.join(" or ")}.`,
          403,
          "FORBIDDEN"
        )
      );
    }

    next();
  };
}
