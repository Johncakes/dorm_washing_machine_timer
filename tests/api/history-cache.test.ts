import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as history } from "@/app/api/laundry/history/route";
import { openDatabase } from "@/lib/server/db";
import { machineDevices, machineVersion } from "@/lib/server/cycles";
import { resetPoller, usePollerDatabase } from "@/lib/server/poller";
import { apiRequest } from "../helpers";

const DEVICE_A = "aaaaaaaa-2222-4333-8444-555555555555";
const DEVICE_B = "bbbbbbbb-2222-4333-8444-555555555555";
const DEVICE_C = "cccccccc-2222-4333-8444-555555555555";
const OP = "samsungce.washerOperatingState";

/** Every test starts here, so the logged times fall inside the 30-day window. */
const NOW = new Date("2026-11-28T10:00:00Z");

let db: ReturnType<typeof openDatabase>;

const addMachine = (deviceId: string, number: number) =>
  db
    .prepare("INSERT INTO machines (device_id, kind, number, first_seen, last_seen) VALUES (?, 'washer', ?, ?, ?)")
    .run(deviceId, number, "2026-11-27T01:00:00Z", "2026-11-27T09:00:00Z");

const logState = (deviceId: string, value: string, observedAt: string) =>
  db
    .prepare(
      "INSERT INTO attribute_changes (device_id, component, capability, attribute, value, samsung_at, observed_at) VALUES (?, 'main', ?, 'operatingState', ?, NULL, ?)",
    )
    .run(deviceId, OP, JSON.stringify(value), observedAt);

/** The outcome of each cycle of washer `id`, newest first. */
const outcomes = async (id: number) => {
  const body = await (await history(apiRequest(`laundry/history?kind=washer&id=${id}`))).json();

  return body.cycles.map((cycle: { outcome: string }) => cycle.outcome);
};

/**
 * Changes what rebuilding washer 1's history would answer ("running" becomes "paused") without
 * logging anything new, so a repeated answer can only have come from the cache.
 */
const rewriteHistoryOfA = () =>
  db.prepare("UPDATE attribute_changes SET value = '\"paused\"' WHERE device_id = ? AND value = '\"running\"'").run(DEVICE_A);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetPoller();
  db = openDatabase(":memory:");
  usePollerDatabase(db);

  // Washer 1 is running; washer 2 is idle.
  addMachine(DEVICE_A, 1);
  addMachine(DEVICE_B, 2);
  logState(DEVICE_A, "ready", "2026-11-28T08:00:00Z");
  logState(DEVICE_A, "running", "2026-11-28T09:00:00Z");
  logState(DEVICE_B, "ready", "2026-11-28T08:30:00Z");

  expect(await outcomes(1)).toEqual(["running"]);
});

afterEach(() => {
  vi.useRealTimers();
  resetPoller();
});

describe("per-machine history cache", () => {
  it("keeps a machine's answer when only another machine changes", async () => {
    rewriteHistoryOfA();
    logState(DEVICE_B, "running", "2026-11-28T09:30:00Z");

    expect(await outcomes(1)).toEqual(["running"]);
    // Washer 2's own answer did notice its change.
    expect(await outcomes(2)).toEqual(["running"]);
  });

  it("rebuilds a machine's answer once a change is logged for it", async () => {
    rewriteHistoryOfA();
    expect(await outcomes(1)).toEqual(["running"]);

    logState(DEVICE_A, "ready", "2026-11-28T09:45:00Z");

    // Rebuilt from the log: the rewritten "paused" cycle, now ended by the new "ready".
    expect(await outcomes(1)).toEqual(["stopped"]);
  });

  it("rebuilds when the slot is linked to a different device", async () => {
    addMachine(DEVICE_C, 3);
    logState(DEVICE_C, "ready", "2026-11-28T08:10:00Z");
    logState(DEVICE_C, "running", "2026-11-28T08:20:00Z");
    logState(DEVICE_C, "ready", "2026-11-28T08:50:00Z");

    expect(await outcomes(1)).toEqual(["running"]);

    // Washer 1 is now device C's slot; device A moves out of the way. No new change is logged.
    db.prepare("UPDATE machines SET number = 9 WHERE device_id = ?").run(DEVICE_A);
    db.prepare("UPDATE machines SET number = 1 WHERE device_id = ?").run(DEVICE_C);

    expect(await outcomes(1)).toEqual(["stopped"]);
  });

  it("stops reusing an answer after 60 seconds even when nothing changed", async () => {
    rewriteHistoryOfA();
    expect(await outcomes(1)).toEqual(["running"]);

    vi.setSystemTime(new Date(NOW.getTime() + 59_000));
    expect(await outcomes(1)).toEqual(["running"]);

    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    expect(await outcomes(1)).toEqual(["paused"]);
  });
});

describe("machineVersion", () => {
  const versionOf = (id: number) => machineVersion(db, machineDevices(db, { kind: "washer", id }));

  it("moves only with changes of the machine's own devices", () => {
    const before = { a: versionOf(1), b: versionOf(2) };

    logState(DEVICE_B, "running", "2026-11-28T09:30:00Z");

    expect(versionOf(1)).toBe(before.a);
    expect(versionOf(2)).not.toBe(before.b);
  });

  it("is stable for a slot with no device", () => {
    expect(versionOf(7)).toBe(versionOf(7));
  });

  it("answers from the (device_id, observed_at) index", () => {
    const plan = db
      .prepare("EXPLAIN QUERY PLAN SELECT MAX(id) AS id FROM attribute_changes WHERE device_id IN (?, ?)")
      .all(DEVICE_A, DEVICE_B)
      .map((row) => String(row.detail))
      .join("\n");

    expect(plan).toContain("attribute_changes_by_device");
  });
});
