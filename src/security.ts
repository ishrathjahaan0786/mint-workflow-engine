import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { AuthTokenPayload } from "./types.js";

const JWT_ALGORITHM = "HS256";
const ACCESS_TOKEN_EXPIRE_SECONDS = 30 * 60;

const configuredSecret = process.env.JWT_SECRET;
const jwtSecret =
  configuredSecret && !configuredSecret.startsWith("change_me")
    ? configuredSecret
    : crypto.randomBytes(48).toString("base64url");

if (!configuredSecret || configuredSecret.startsWith("change_me")) {
  console.warn(
    "[MINT] JWT_SECRET not set — using an ephemeral in-memory secret for this session."
  );
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password: string, hashedPassword: string): boolean {
  return bcrypt.compareSync(password, hashedPassword);
}

export function createAccessToken(userId: string, tenantId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: AuthTokenPayload = {
    sub: userId,
    tenant_id: tenantId,
    iat: now,
    exp: now + ACCESS_TOKEN_EXPIRE_SECONDS,
  };
  return jwt.sign(payload, jwtSecret, { algorithm: JWT_ALGORITHM });
}

export function decodeAccessToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, jwtSecret, {
    algorithms: [JWT_ALGORITHM],
  });
  if (
    typeof decoded !== "object" ||
    decoded === null ||
    typeof decoded.sub !== "string" ||
    typeof decoded.tenant_id !== "string" ||
    typeof decoded.iat !== "number" ||
    typeof decoded.exp !== "number"
  ) {
    throw new Error("Invalid token payload");
  }
  return decoded as AuthTokenPayload;
}

export function generateSecret(byteLength = 36): string {
  return crypto.randomBytes(byteLength).toString("base64url");
}

export function verifyWebhookSignature(
  timestamp: string,
  signature: string,
  rawBody: Buffer,
  secret: string,
  maxTimestampDiffSeconds = 300
): boolean {
  const requestTs = Number(timestamp);
  if (!Number.isInteger(requestTs)) {
    return false;
  }

  const nowTs = Math.floor(Date.now() / 1000);
  if (Math.abs(nowTs - requestTs) > maxTimestampDiffSeconds) {
    return false;
  }

  if (!signature || !secret) {
    return false;
  }

  let supplied = signature.trim();
  if (supplied.startsWith("sha256=")) {
    supplied = supplied.slice(7);
  }

  const signedPayload = Buffer.concat([
    Buffer.from(`${timestamp}.`, "utf-8"),
    rawBody,
  ]);
  const expected = crypto
    .createHmac("sha256", secret)
    .update(signedPayload)
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "utf-8");
  const suppliedBuf = Buffer.from(supplied, "utf-8");
  if (expectedBuf.length !== suppliedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, suppliedBuf);
}
