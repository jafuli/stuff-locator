// @vitest-environment node
//
// Node environment for the real global Response/Request, as in
// household-bootstrap-route.test.ts.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn(() => Promise.resolve({})) }));
vi.mock("@/server/db/server", () => ({ createClient }));

const { pingDatabase, cleanUpDemos } = vi.hoisted(() => ({ pingDatabase: vi.fn(), cleanUpDemos: vi.fn() }));
vi.mock("@/server/services/keep-alive", () => ({ pingDatabase, cleanUpDemos }));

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
  cleanUpDemos.mockReset();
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

  test("200 `{ ok: true }` with the right secret, after the ping and the demo sweep", async () => {
    pingDatabase.mockResolvedValue({ ok: true });
    cleanUpDemos.mockResolvedValue({ ok: true });

    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(pingDatabase).toHaveBeenCalledTimes(1);
    expect(cleanUpDemos).toHaveBeenCalledTimes(1);
  });

  test("a failed ping skips the sweep", async () => {
    pingDatabase.mockResolvedValue({ ok: false, error: "down" });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(request(`Bearer ${SECRET}`));

    expect(response.status).toBe(500);
    expect(cleanUpDemos).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  test("a failed sweep is a 500 that logs the error but doesn't leak it", async () => {
    pingDatabase.mockResolvedValue({ ok: true });
    cleanUpDemos.mockResolvedValue({ ok: false, error: "permission denied for function cleanup_demos" });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await GET(request(`Bearer ${SECRET}`));
    const body = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(body)).toEqual({ ok: false });
    expect(consoleError).toHaveBeenCalledWith(
      "[keep-alive] demo cleanup",
      "permission denied for function cleanup_demos",
    );
    consoleError.mockRestore();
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
