import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** A 256-bit random token, base64url. Shown once; only its hash is stored. */
export const generateToken = (): string => randomBytes(32).toString("base64url");

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Constant-time comparison for secrets held in config (the setup token). */
export function secretEquals(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
