import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { migrate, openDatabase, readMeta, writeMeta } from "@/lib/server/db";
import { clearHealthCache } from "@/lib/server/health-cache";
import {
  adoptToken,
  currentReading,
  pollOnce,
  pollerStatus,
  removeAccount,
  resetPoller,
  smartThingsMachines,
  startPoller,
  usePollerDatabase,
} from "@/lib/server/poller";
import { SESSION_KEY, listItem, mockSamsung, runningWasher } from "../helpers";

const TOKEN_A = "token-for-account-a-000000000000";
const TOKEN_B = "token-for-account-b-000000000000";
const WASHER_1 = "11111111-1111-1111-1111-111111111111";
const WASHER_2 = "22222222-2222-2222-2222-222222222222";

const washer = (id: number, deviceId: string) => ({ kind: "washer" as const, id, deviceId, label: `Washer ${id}` });

/**
 * A SmartThings mock with several accounts: each token sees only its own devices.
 * A token listed in `expired` gets 401, one in `limited` gets 429. Returns the spy.
 */
interface Refusals {
  expired?: readonly string[];
  limited?: readonly string[];
}

function samsung(accounts: Record<string, string[]>, { expired = [], limited = [] }: Refusals = {}) {
  return mockSamsung((url, init) => {
    const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "";

    if (expired.includes(token)) return new Response("", { status: 401 });

    if (limited.includes(token)) return new Response("", { status: 429, headers: { "x-ratelimit-reset": "60" } });

    const devices = accounts[token] ?? [];

    if (url === "https://api.smartthings.com/v1/devices")
      return Response.json({ items: devices.map((id) => listItem(id, "samsungce.washerOperatingState")), _links: {} });

    const deviceId = url.split("/devices/")[1]?.split("/")[0] ?? "";

    if (!devices.includes(deviceId)) return new Response("", { status: 403 });

    return Response.json(url.endsWith("/health") ? { state: "ONLINE" } : runningWasher);
  });
}

/** Which token each device's /status request used. */
const tokensUsed = (fetch: ReturnType<typeof mockSamsung>) =>
  fetch.mock.calls
    .filter(([url]) => String(url).endsWith("/status"))
    .map(([url, init]) => [String(url).split("/devices/")[1]?.split("/")[0], new Headers(init?.headers).get("authorization")]);

const reading = (id: number) => currentReading()?.find((state) => state.kind === "washer" && state.id === id);

let db: DatabaseSync;

beforeEach(async () => {
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  clearHealthCache();
  resetPoller();
  db = openDatabase(":memory:");
  usePollerDatabase(db);
  // currentReading needs a running poller; the timer itself never fires within a test.
  await startPoller(":memory:");
});

afterEach(() => {
  resetPoller();
});

describe("accounts migration", () => {
  it("moves a token kept in meta into account 1", () => {
    const old = openDatabase(":memory:");
    old.exec("DROP TABLE accounts; PRAGMA user_version = 3;");
    writeMeta(old, "token", "sealed-token");
    writeMeta(old, "token_set_at", "2026-12-01T00:00:00.000Z");
    writeMeta(old, "smartthings", JSON.stringify([{ kind: "washer", deviceId: WASHER_1, label: "Washer 1" }]));

    migrate(old);

    expect(old.prepare("SELECT id, name, token, token_set_at, machines FROM accounts").all()).toEqual([
      {
        id: 1,
        name: "계정 1",
        token: "sealed-token",
        token_set_at: "2026-12-01T00:00:00.000Z",
        machines: JSON.stringify([{ kind: "washer", deviceId: WASHER_1, label: "Washer 1" }]),
      },
    ]);
    expect(readMeta(old, "token")).toBeNull();
    expect(readMeta(old, "smartthings")).toBeNull();
  });

  it("adds no account when no token was ever connected", () => {
    const old = openDatabase(":memory:");
    old.exec("DROP TABLE accounts; PRAGMA user_version = 3;");

    migrate(old);

    expect(old.prepare("SELECT COUNT(*) AS n FROM accounts").get()?.n).toBe(0);
  });
});

describe("several accounts", () => {
  it("reads each account's machines with its own token", async () => {
    const fetch = samsung({ [TOKEN_A]: [WASHER_1], [TOKEN_B]: [WASHER_2] });

    await adoptToken(TOKEN_A, [washer(1, WASHER_1)], [], { name: "다산" });
    await adoptToken(TOKEN_B, [washer(2, WASHER_2)], [], { name: "백업" });
    await pollOnce();

    expect(tokensUsed(fetch).toSorted()).toEqual([
      [WASHER_1, `Bearer ${TOKEN_A}`],
      [WASHER_2, `Bearer ${TOKEN_B}`],
    ]);
    expect(reading(1)?.status).toBe("running");
    expect(reading(2)?.status).toBe("running");
    expect(pollerStatus().accounts).toMatchObject([
      { id: 1, name: "다산", state: "connected", machineCount: 1 },
      { id: 2, name: "백업", state: "connected", machineCount: 1 },
    ]);
  });

  it("keeps the other account's machines live when one token expires", async () => {
    await adoptToken(TOKEN_A, [washer(1, WASHER_1)], []);
    await adoptToken(TOKEN_B, [washer(2, WASHER_2)], []);
    samsung({ [TOKEN_A]: [WASHER_1], [TOKEN_B]: [WASHER_2] }, { expired: [TOKEN_A] });

    await pollOnce();

    expect(pollerStatus()).toMatchObject({ polling: true, live: true });
    expect(pollerStatus().accounts.map((account) => account.state)).toEqual(["expired", "connected"]);
    expect(reading(2)?.status).toBe("running");
    expect(reading(1)).toMatchObject({ status: "unavailable", course: "SmartThings 토큰이 만료됐어요" });
    // Data still comes in, so this isn't an outage.
    expect(db.prepare("SELECT COUNT(*) AS n FROM outages WHERE ended_at IS NULL").get()?.n).toBe(0);
  });

  it("goes Offline with a token_expired outage once every token has expired", async () => {
    await adoptToken(TOKEN_A, [washer(1, WASHER_1)], []);
    await adoptToken(TOKEN_B, [washer(2, WASHER_2)], []);
    samsung({}, { expired: [TOKEN_A, TOKEN_B] });

    await pollOnce();

    expect(pollerStatus()).toMatchObject({ polling: false, live: false });
    expect(db.prepare("SELECT reason FROM outages WHERE ended_at IS NULL").all()).toEqual([{ reason: "token_expired" }]);
  });

  it("reads a machine both accounts list with the other account once the first expires", async () => {
    await adoptToken(TOKEN_A, [washer(1, WASHER_1)], []);
    await adoptToken(TOKEN_B, [washer(1, WASHER_1)], []);

    let fetch = samsung({ [TOKEN_A]: [WASHER_1], [TOKEN_B]: [WASHER_1] }, { expired: [TOKEN_A] });
    await pollOnce();

    fetch = samsung({ [TOKEN_A]: [WASHER_1], [TOKEN_B]: [WASHER_1] }, { expired: [TOKEN_A] });
    await pollOnce();

    expect(tokensUsed(fetch)).toEqual([[WASHER_1, `Bearer ${TOKEN_B}`]]);
    expect(reading(1)?.status).toBe("running");
    expect(smartThingsMachines()).toEqual([{ kind: "washer", deviceId: WASHER_1, label: "Washer 1", accounts: ["계정 1", "계정 2"] }]);
  });

  it("waits out one account's rate limit without stopping the other", async () => {
    await adoptToken(TOKEN_A, [washer(1, WASHER_1)], []);
    await adoptToken(TOKEN_B, [washer(2, WASHER_2)], []);
    const now = Date.now();

    samsung({ [TOKEN_A]: [WASHER_1], [TOKEN_B]: [WASHER_2] }, { limited: [TOKEN_A] });
    await pollOnce(now);

    const fetch = samsung({ [TOKEN_A]: [WASHER_1], [TOKEN_B]: [WASHER_2] });
    await pollOnce(now + 10_000);

    // Account A is still waiting, so only B was asked.
    expect(tokensUsed(fetch)).toEqual([[WASHER_2, `Bearer ${TOKEN_B}`]]);
    expect(pollerStatus(now + 10_000).accounts.map((account) => account.state)).toEqual(["paused", "connected"]);
  });

  it("shows a machine as disconnected once the only account listing it is removed", async () => {
    await adoptToken(TOKEN_A, [washer(1, WASHER_1)], []);
    await adoptToken(TOKEN_B, [washer(2, WASHER_2)], []);
    samsung({ [TOKEN_A]: [WASHER_1], [TOKEN_B]: [WASHER_2] });

    expect(removeAccount(2)).toBe(true);
    await pollOnce();

    expect(reading(2)?.status).toBe("disconnected");
    expect(db.prepare("SELECT id FROM accounts").all()).toEqual([{ id: 1 }]);
  });

  it("keeps every account across a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "laundry-accounts-"));
    const path = join(dir, "laundry.db");

    try {
      resetPoller();
      samsung({ [TOKEN_A]: [WASHER_1], [TOKEN_B]: [WASHER_2] });
      await startPoller(path);
      await adoptToken(TOKEN_A, [washer(1, WASHER_1)], [], { name: "다산" });
      await adoptToken(TOKEN_B, [washer(2, WASHER_2)], [], { name: "백업" });

      resetPoller();
      await startPoller(path);

      expect(pollerStatus().accounts).toMatchObject([
        { id: 1, name: "다산", state: "connected", foundCount: 1 },
        { id: 2, name: "백업", state: "connected", foundCount: 1 },
      ]);
    } finally {
      resetPoller();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
