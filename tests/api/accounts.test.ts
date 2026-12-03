import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/admin/login/route";
import { DELETE as removeAccount, PATCH as renameAccount, POST as connectToken } from "@/app/api/admin/token/route";
import { openDatabase } from "@/lib/server/db";
import { resetThrottle } from "@/lib/server/admin";
import { clearHealthCache } from "@/lib/server/health-cache";
import { resetPoller, usePollerDatabase } from "@/lib/server/poller";
import { MAX_ACCOUNTS } from "@/lib/laundry/schemas";
import type { TokenRequest } from "@/lib/laundry/types";
import { SESSION_KEY, TOKEN, apiRequest, cookiePair, healthySamsung, noSamsung } from "../helpers";

const ADMIN = { user: "admin", password: "correct horse battery" };

const adminCookie = async () =>
  cookiePair((await login(apiRequest("admin/login", { method: "POST", body: ADMIN }))).headers.get("set-cookie"));

const connect = (cookie: string, body: Omit<TokenRequest, "token">) =>
  connectToken(apiRequest("admin/token", { method: "POST", body: { token: TOKEN, ...body }, cookie }));

beforeEach(() => {
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  vi.stubEnv("LAUNDRY_ADMIN_USER", ADMIN.user);
  vi.stubEnv("LAUNDRY_ADMIN_PASSWORD", ADMIN.password);
  clearHealthCache();
  resetThrottle();
  resetPoller();
  usePollerDatabase(openDatabase(":memory:"));
});

describe("SmartThings accounts", () => {
  it("adds an account per token without an id, and renews one with an id", async () => {
    const cookie = await adminCookie();
    healthySamsung();

    const first = await (await connect(cookie, { name: "다산" })).json();
    expect(first.accounts).toMatchObject([{ id: 1, name: "다산", state: "connected", foundCount: 1 }]);

    const second = await (await connect(cookie, {})).json();
    expect(second.accounts.map((account: { name: string }) => account.name)).toEqual(["다산", "계정 2"]);

    const renewed = await (await connect(cookie, { accountId: 1 })).json();
    expect(renewed.accounts).toHaveLength(2);
  });

  it("refuses an account that doesn't exist and more than the maximum", async () => {
    const cookie = await adminCookie();
    healthySamsung();

    const missing = await connect(cookie, { accountId: 9 });
    expect(missing.status).toBe(404);
    expect((await missing.json()).code).toBe("NO_ACCOUNT");

    for (let i = 0; i < MAX_ACCOUNTS; i++) expect((await connect(cookie, {})).status).toBe(200);

    const tooMany = await connect(cookie, {});
    expect(tooMany.status).toBe(400);
    expect((await tooMany.json()).code).toBe("TOO_MANY_ACCOUNTS");
  });

  it("renames and removes accounts", async () => {
    const cookie = await adminCookie();
    healthySamsung();
    await connect(cookie, {});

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
      await connectToken(apiRequest("admin/token", { method: "POST", body: { token: TOKEN } })),
      await renameAccount(apiRequest("admin/token", { method: "PATCH", body: { accountId: 1, name: "x" } })),
      await removeAccount(apiRequest("admin/token", { method: "DELETE", body: { accountId: 1 } })),
    ])
      expect(response.status).toBe(401);
  });
});
