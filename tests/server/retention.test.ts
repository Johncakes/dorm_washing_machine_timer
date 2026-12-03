import { beforeEach, describe, expect, it } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "@/lib/server/db";
import { LOG_RETENTION_DAYS, pruneLog } from "@/lib/server/recorder";

const NOW = Date.parse("2026-12-31T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();

let db: DatabaseSync;

const addChange = (deviceId: string, attribute: string, value: string, observedAt: string) =>
  db
    .prepare(
      "INSERT INTO attribute_changes (device_id, component, capability, attribute, value, observed_at) VALUES (?, 'main', 'samsungce.washerOperatingState', ?, ?, ?)",
    )
    .run(deviceId, attribute, value, observedAt);

const remaining = () =>
  db
    .prepare("SELECT device_id, attribute, value FROM attribute_changes ORDER BY id")
    .all()
    .map((row) => ({ ...row }));

beforeEach(() => {
  db = openDatabase(":memory:");
});

describe("pruneLog", () => {
  it("keeps 30 days", () => {
    expect(LOG_RETENTION_DAYS).toBe(30);
  });

  it("deletes old changes but keeps each attribute's newest one from before the cutoff", () => {
    addChange("a", "operatingState", "running", daysAgo(40));
    addChange("a", "operatingState", "ready", daysAgo(35));
    addChange("a", "remainingTime", "10", daysAgo(39));
    addChange("b", "operatingState", "ready", daysAgo(50));
    addChange("a", "operatingState", "running", daysAgo(1));

    expect(pruneLog(db, NOW)).toEqual({ changes: 1, outages: 0 });
    expect(remaining()).toEqual([
      { device_id: "a", attribute: "operatingState", value: "ready" },
      { device_id: "a", attribute: "remainingTime", value: "10" },
      { device_id: "b", attribute: "operatingState", value: "ready" },
      { device_id: "a", attribute: "operatingState", value: "running" },
    ]);
  });

  it("leaves everything inside the window alone", () => {
    addChange("a", "operatingState", "running", daysAgo(29));
    addChange("a", "operatingState", "ready", daysAgo(2));

    expect(pruneLog(db, NOW).changes).toBe(0);
    expect(remaining()).toHaveLength(2);
  });

  it("deletes finished outages that ended before the cutoff, never open ones", () => {
    const outage = db.prepare("INSERT INTO outages (started_at, ended_at, reason) VALUES (?, ?, ?)");

    outage.run(daysAgo(45), daysAgo(44), "server_stopped");
    outage.run(daysAgo(31), daysAgo(29), "upstream_error");
    outage.run(daysAgo(60), null, "no_token");

    expect(pruneLog(db, NOW).outages).toBe(1);
    expect(
      db
        .prepare("SELECT reason FROM outages ORDER BY id")
        .all()
        .map((row) => row.reason),
    ).toEqual(["upstream_error", "no_token"]);
  });
});
