import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as clearLog, GET as readLog } from "@/app/api/admin/errors/route";
import { POST as login } from "@/app/api/admin/login/route";
import { POST as report } from "@/app/api/laundry/errors/route";
import { ErrorLogResponseSchema } from "@/lib/laundry/schemas";
import { resetThrottle } from "@/lib/server/admin";
import { resetPoller, startPoller } from "@/lib/server/poller";
import { ORIGIN, SESSION_KEY, apiRequest } from "../helpers";

const ADMIN = { user: "admin", password: "correct horse" };
const REPORT = { message: "TypeError: x is not a function", stack: "at go (/app.js:1:2)", page: "/" };

const send = (body: Partial<typeof REPORT>, forwardedFor?: string) =>
  report(apiRequest("laundry/errors", { method: "POST", body, forwardedFor }));

async function signIn(): Promise<string> {
  const response = await login(apiRequest("admin/login", { method: "POST", body: ADMIN }));

  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}

const logged = async (response: Response) => ErrorLogResponseSchema.parse(await response.json()).errors;

beforeEach(async () => {
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  vi.stubEnv("LAUNDRY_ADMIN_USER", ADMIN.user);
  vi.stubEnv("LAUNDRY_ADMIN_PASSWORD", ADMIN.password);
  resetThrottle();
  resetPoller();
  await startPoller(":memory:");
});

afterEach(() => resetPoller());

describe("the error log", () => {
  it("shows a visitor's error to the admin, who can clear the log", async () => {
    expect((await send(REPORT)).status).toBe(204);

    const cookie = await signIn();
    const errors = await logged(await readLog(apiRequest("admin/errors", { cookie })));

    expect(errors).toMatchObject([{ source: "browser", message: REPORT.message, detail: REPORT.stack, page: "/", count: 1 }]);
    expect(await logged(await clearLog(apiRequest("admin/errors", { method: "DELETE", body: {}, cookie })))).toEqual([]);
  });

  it("is closed to everyone else", async () => {
    await send(REPORT);

    expect((await readLog(apiRequest("admin/errors"))).status).toBe(401);
    expect((await clearLog(apiRequest("admin/errors", { method: "DELETE", body: {} }))).status).toBe(401);

    const cookie = await signIn();
    const crossSite = apiRequest("admin/errors", { method: "DELETE", body: {}, cookie, origin: "https://evil.example" });

    expect((await clearLog(crossSite)).status).toBe(403);
    expect(await logged(await readLog(apiRequest("admin/errors", { cookie })))).toHaveLength(1);
  });

  it("refuses reports that are malformed, too long or from another site", async () => {
    expect((await send({ message: "no stack or page" })).status).toBe(400);
    expect((await send({ ...REPORT, stack: "x".repeat(4001) })).status).toBe(400);
    expect((await report(apiRequest("laundry/errors", { method: "POST", body: REPORT, origin: `${ORIGIN}1` }))).status).toBe(403);
  });

  it("stops taking reports from an address that sends too many", async () => {
    let status = 0;

    for (let i = 0; i < 61; i++) status = (await send(REPORT, "203.0.113.9")).status;

    expect(status).toBe(429);
    expect((await send(REPORT, "203.0.113.10")).status).toBe(204);
  });
});
