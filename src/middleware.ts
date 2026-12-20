import type { NextFunction, Request, Response } from "express";
import { HttpError } from "./graphValidator.js";
import { decodeAccessToken } from "./security.js";
import { users } from "./store.js";
import type { User } from "./types.js";

export interface AuthenticatedRequest extends Request {
  currentUser?: User;
  rawBody?: Buffer;
}

export function requireAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    next(
      new HttpError(401, "Invalid or expired authentication token", {
        "WWW-Authenticate": "Bearer",
      })
    );
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const payload = decodeAccessToken(token);
    const user = users.get(payload.sub);
    if (!user || user.tenant_id !== payload.tenant_id || !user.is_active) {
      next(
        new HttpError(401, "Invalid or expired authentication token", {
          "WWW-Authenticate": "Bearer",
        })
      );
      return;
    }
    req.currentUser = user;
    next();
  } catch {
    next(
      new HttpError(401, "Invalid or expired authentication token", {
        "WWW-Authenticate": "Bearer",
      })
    );
  }
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof HttpError) {
    if (err.headers) {
      for (const [k, v] of Object.entries(err.headers)) {
        res.setHeader(k, v);
      }
    }
    res.status(err.statusCode).json({ detail: err.message });
    return;
  }
  console.error("[MINT] Unhandled error:", err);
  res.status(500).json({ detail: "Internal server error" });
}
