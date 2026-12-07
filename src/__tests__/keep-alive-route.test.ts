// @vitest-environment node
//
// Node environment for the real global Response/Request, as in
// household-bootstrap-route.test.ts.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn(() => Promise.resolve({})) }));
vi.mock("@/server/db/server", () => ({ createClient }));

const { pingDatabase } = vi.hoisted(() => ({ pingDatabase: vi.fn() }));
vi.mock("@/server/services/keep-alive", () => ({ pingDatabase }));

import { GET } from "@/app/api/keep-alive/route";

const SECRET = "test-cron-secret";

function request(authorization?: string): Request {
  return new Request("http://localhost/api/keep-alive", {
    headers: authorization === undefined ? {} : { authorization },
  });
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  createClient.mockClear();
  pingDatabase.mockReset();
});

describe("GET /api/keep-alive", () => {
  test("401 without an Authorization header, and the database is never touched", async () => {
    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(createClient).not.toHaveBeenCalled();
    expect(pingDatabase).not.toHaveBeenCalled();
  });

  test("401 with the wrong secret", async () => {
    const response = await GET(request("Bearer wrong"));

    expect(response.status).toBe(401);
    expect(pingDatabase).not.toHaveBeenCalled();
  });

  test("401 when CRON_SECRET isn't set, whatever the request carries", async () => {
    vi.stubEnv("CRON_SECRET", undefined);

    const response = await GET(request("Bearer undefined"));

    expect(response.status).toBe(401);
    expect(pingDatabase).not.toHaveBeenCalled();
  });

  test("200 `{ ok: true }` with the right secret", async () => {
    pingDatabase.mockResolvedValue({ ok: true });

    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(pingDatabase).toHaveBeenCalledTimes(1);
  });

  test("500 without leaking the raw error, but logs it", async () => {
    pingDatabase.mockResolvedValue({ ok: false, error: "permission denied for function keep_alive" });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(request(`Bearer ${SECRET}`));
    const body = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(body)).toEqual({ ok: false });
    expect(body).not.toContain("permission denied");
    expect(consoleError).toHaveBeenCalledWith("[keep-alive]", "permission denied for function keep_alive");
    consoleError.mockRestore();
  });
});
