import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/admin/login/route";
import { DELETE as removeAccount, PATCH as renameAccount } from "@/app/api/admin/token/route";
import { openDatabase } from "@/lib/server/db";
import { resetThrottle } from "@/lib/server/admin";
import { adoptToken, resetPoller, usePollerDatabase } from "@/lib/server/poller";
import { MAX_ACCOUNTS } from "@/lib/laundry/schemas";
import { SESSION_KEY, SESSION_MACHINES, TOKEN, apiRequest, cookiePair, healthySamsung, noSamsung } from "../helpers";

const ADMIN = { user: "admin", password: "correct horse battery" };

const adminCookie = async () =>
  cookiePair((await login(apiRequest("admin/login", { method: "POST", body: ADMIN }))).headers.get("set-cookie"));

const connect = (options: Parameters<typeof adoptToken>[3] = {}) => adoptToken(TOKEN, SESSION_MACHINES, [], options);

beforeEach(() => {
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  vi.stubEnv("LAUNDRY_ADMIN_USER", ADMIN.user);
  vi.stubEnv("LAUNDRY_ADMIN_PASSWORD", ADMIN.password);
  resetThrottle();
  resetPoller();
  usePollerDatabase(openDatabase(":memory:"));
});

describe("SmartThings accounts", () => {
  it("adds an account without an id, and renews one with an id", async () => {
    healthySamsung();

    expect(await connect({ name: "다산" })).toBe(1);
    expect(await connect()).toBe(2);
    expect(await connect({ accountId: 1 })).toBe(1);
  });

  it("refuses an account that doesn't exist and more than the maximum", async () => {
    healthySamsung();

    await expect(connect({ accountId: 9 })).rejects.toMatchObject({ code: "NO_ACCOUNT" });

    for (let i = 0; i < MAX_ACCOUNTS; i++) await connect();

    await expect(connect()).rejects.toMatchObject({ code: "TOO_MANY_ACCOUNTS" });
  });

  it("renames and removes accounts", async () => {
    const cookie = await adminCookie();
    healthySamsung();
    await connect();

    const renamed = await renameAccount(apiRequest("admin/token", { method: "PATCH", body: { accountId: 1, name: " 백업 " }, cookie }));
    expect((await renamed.json()).accounts).toMatchObject([{ id: 1, name: "백업" }]);

    const blank = await renameAccount(apiRequest("admin/token", { method: "PATCH", body: { accountId: 1, name: "  " }, cookie }));
    expect(blank.status).toBe(400);

    const removed = await removeAccount(apiRequest("admin/token", { method: "DELETE", body: { accountId: 1 }, cookie }));
    expect(await removed.json()).toMatchObject({ polling: false, accounts: [] });

    const again = await removeAccount(apiRequest("admin/token", { method: "DELETE", body: { accountId: 1 }, cookie }));
    expect(again.status).toBe(404);
  });

  it("is admin only", async () => {
    noSamsung();

    for (const response of [
      await renameAccount(apiRequest("admin/token", { method: "PATCH", body: { accountId: 1, name: "x" } })),
      await removeAccount(apiRequest("admin/token", { method: "DELETE", body: { accountId: 1 } })),
    ])
      expect(response.status).toBe(401);
  });
});
