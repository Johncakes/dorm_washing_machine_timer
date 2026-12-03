import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase, readMeta } from "@/lib/server/db";
import { adoptToken, currentReading, pollOnce, pollerStatus, resetPoller, startPoller, usePollerDatabase } from "@/lib/server/poller";
import { clearHealthCache } from "@/lib/server/health-cache";
import { SESSION_KEY, SESSION_MACHINES, TOKEN, healthySamsung, mockSamsung, noSamsung } from "../helpers";

const outages = (db: DatabaseSync) => db.prepare("SELECT ended_at IS NULL AS open, reason FROM outages ORDER BY id").all();
const storedToken = (db: DatabaseSync, id: number) => db.prepare("SELECT token FROM accounts WHERE id = ?").get(id)?.token ?? null;
const changeCount = (db: DatabaseSync) => db.prepare("SELECT COUNT(*) AS n FROM attribute_changes").get()?.n;

let db: DatabaseSync;

beforeEach(() => {
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  clearHealthCache();
  resetPoller();
  db = openDatabase(":memory:");
  usePollerDatabase(db);
});

afterEach(() => {
  vi.useRealTimers();
  resetPoller();
});

describe("pollOnce", () => {
  it("records a no-token outage without contacting Samsung", async () => {
    const fetch = noSamsung();
    await pollOnce();

    expect(fetch).not.toHaveBeenCalled();
    expect(outages(db)).toEqual([{ open: 1, reason: "no_token" }]);
  });

  it("logs changes with an adopted token and closes the outage", async () => {
    await pollOnce();
    healthySamsung();
    await adoptToken(TOKEN, SESSION_MACHINES, []);
    await pollOnce();

    expect(changeCount(db)).toBeGreaterThan(0);
    expect(outages(db)).toEqual([{ open: 0, reason: "no_token" }]);
    expect(readMeta(db, "last_poll_ok")).not.toBeNull();

    // The token is stored encrypted, never as plain text.
    const sealed = storedToken(db, 1);
    expect(sealed).not.toBeNull();
    expect(sealed).not.toContain(TOKEN);
  });

  it("forgets an expired token", async () => {
    await adoptToken(TOKEN, SESSION_MACHINES, []);
    mockSamsung(() => new Response("", { status: 401 }));
    await pollOnce();

    expect(pollerStatus().polling).toBe(false);
    expect(storedToken(db, 1)).toBeNull();
    expect(outages(db)).toEqual([{ open: 1, reason: "token_expired" }]);

    // The next poll has no token, but the outage keeps saying why.
    await pollOnce();
    expect(outages(db)).toEqual([{ open: 1, reason: "token_expired" }]);
  });

  it("waits out a rate limit before asking again", async () => {
    await adoptToken(TOKEN, SESSION_MACHINES, []);
    const fetch = mockSamsung(() => new Response("", { status: 429, headers: { "x-ratelimit-reset": "60" } }));
    const now = Date.now();
    await pollOnce(now);
    const calls = fetch.mock.calls.length;

    await pollOnce(now + 30_000);
    expect(fetch.mock.calls.length).toBe(calls);

    await pollOnce(now + 61_000);
    expect(fetch.mock.calls.length).toBeGreaterThan(calls);
    expect(outages(db)).toEqual([{ open: 1, reason: "rate_limited" }]);
  });
});

describe("startPoller", () => {
  it("keeps the token across a restart and marks the downtime", async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), "laundry-poller-"));
    const path = join(dir, "laundry.db");

    try {
      resetPoller();
      healthySamsung();
      await startPoller(path);
      await adoptToken(TOKEN, SESSION_MACHINES, []);
      await pollOnce();

      expect(currentReading()).toMatchObject([{ kind: "washer", id: 1, status: "running" }]);

      // Server stops; a minute later it starts again.
      resetPoller();
      vi.setSystemTime(Date.now() + 60_000);
      await startPoller(path);
      await vi.advanceTimersByTimeAsync(0);

      expect(pollerStatus().polling).toBe(true);

      const reopened = openDatabase(path);
      // Before the first connect there was no token; then the downtime, closed by the first poll after restart.
      expect(outages(reopened)).toEqual([
        { open: 0, reason: "no_token" },
        { open: 0, reason: "server_stopped" },
      ]);
      reopened.close();
    } finally {
      resetPoller();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves no reading while the poller isn't running", async () => {
    await adoptToken(TOKEN, SESSION_MACHINES, []);

    expect(currentReading()).toBeNull();
  });
});
