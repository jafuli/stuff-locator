// @vitest-environment node
import { describe, expect, test, vi } from "vitest";

// "server-only" throws outside React's server build.
vi.mock("server-only", () => ({}));

import { isAuthorizedCronRequest } from "@/server/cron-auth";

const SECRET = "0123456789abcdef0123456789abcdef";

describe("isAuthorizedCronRequest", () => {
  test("accepts exactly `Bearer <secret>`, the header Vercel Cron sends", () => {
    expect(isAuthorizedCronRequest(`Bearer ${SECRET}`, SECRET)).toBe(true);
  });

  test("refuses a request with no Authorization header", () => {
    expect(isAuthorizedCronRequest(null, SECRET)).toBe(false);
  });

  test("refuses a wrong secret", () => {
    expect(isAuthorizedCronRequest("Bearer not-the-secret", SECRET)).toBe(false);
  });

  test("refuses a wrong secret of the same length (no length shortcut decides it)", () => {
    const sameLength = SECRET.replace(/.$/, "x");
    expect(sameLength).toHaveLength(SECRET.length);
    expect(isAuthorizedCronRequest(`Bearer ${sameLength}`, SECRET)).toBe(false);
  });

  test("refuses the bare secret without the Bearer scheme", () => {
    expect(isAuthorizedCronRequest(SECRET, SECRET)).toBe(false);
  });

  test("a missing CRON_SECRET means always refused, never open", () => {
    expect(isAuthorizedCronRequest("Bearer undefined", undefined)).toBe(false);
    expect(isAuthorizedCronRequest("Bearer ", undefined)).toBe(false);
    expect(isAuthorizedCronRequest(null, undefined)).toBe(false);
  });

  test("an empty CRON_SECRET counts as missing", () => {
    expect(isAuthorizedCronRequest("Bearer ", "")).toBe(false);
  });
});
