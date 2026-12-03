import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * True only when `authHeader` is exactly `Bearer <secret>`, the header
 * Vercel Cron sends when the project has a CRON_SECRET env var.
 *
 * A missing or empty secret means "never authorised", not "open": if the
 * variable is forgotten on a deployment, the route answers 401 to
 * everyone, including Vercel, and the failed runs show up in its logs.
 *
 * The comparison is constant-time. Both sides are hashed first, so the two
 * buffers handed to timingSafeEqual are always 32 bytes: it throws on a
 * length mismatch, and branching on the length would leak it.
 */
export function isAuthorizedCronRequest(authHeader: string | null, secret: string | undefined): boolean {
  if (!secret || authHeader === null) {
    return false;
  }
  const expected = createHash("sha256").update(`Bearer ${secret}`).digest();
  const actual = createHash("sha256").update(authHeader).digest();
  return timingSafeEqual(expected, actual);
}
