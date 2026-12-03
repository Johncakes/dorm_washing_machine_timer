import { beforeEach, describe, expect, it } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "@/lib/server/db";
import type { DeviceEntry } from "@/lib/server/devices";
import { currentOutage, endOutage, observations, recordReadings, startOutage } from "@/lib/server/recorder";
import { DeviceStatusSchema, RawStatusSchema, normalizeStatus, type DeviceReading } from "@/lib/server/smartthings";
import { DEVICE_ID } from "../helpers";

const WASHER: DeviceEntry = { kind: "washer", id: 1, deviceId: DEVICE_ID };

/** A raw status body shaped like a real Samsung washer, trimmed to a few capabilities. */
const washerBody = (remaining: number, operatingState = "running") => ({
  components: {
    main: {
      "samsungce.washerOperatingState": {
        operatingState: { value: operatingState, timestamp: "2026-11-28T03:00:00Z" },
        remainingTime: { value: remaining, unit: "min", timestamp: "2026-11-28T03:01:00Z" },
        remainingTimeStr: { value: "01:13" },
        supportedOperatingStates: { value: ["ready", "running", "paused"] },
        washingProgress: { value: null },
      },
      ocf: { mnfv: { value: "DA_WM_TP1_21_COMMON_30260716" } },
      "samsungce.softwareUpdate": { newVersionAvailable: { value: false } },
    },
    "hca.main": { "hca.washerMode": { mode: { value: "normal" } } },
  },
});

const reading = (body: ReturnType<typeof washerBody> | Record<string, never>, health: string | null = "ONLINE"): DeviceReading => {
  const raw = RawStatusSchema.parse(body);

  return { device: WASHER, raw, health, state: normalizeStatus(WASHER, DeviceStatusSchema.parse(raw), null) };
};

const failedReading = (): DeviceReading => ({ ...reading({}), raw: null, health: null });

const changes = (db: DatabaseSync) =>
  db.prepare("SELECT component, capability, attribute, value, unit, samsung_at, observed_at FROM attribute_changes ORDER BY id").all();

let db: DatabaseSync;

beforeEach(() => {
  db = openDatabase(":memory:");
});

describe("observations", () => {
  it("keeps cycle data and drops firmware, supported lists and duplicates", () => {
    const keys = observations(reading(washerBody(73))).map((o) => `${o.component}/${o.capability}.${o.attribute}`);

    expect(keys).toEqual([
      "main/deviceRead.result",
      "main/deviceHealth.state",
      "main/samsungce.washerOperatingState.operatingState",
      "main/samsungce.washerOperatingState.remainingTime",
      "main/samsungce.washerOperatingState.washingProgress",
      "hca.main/hca.washerMode.mode",
    ]);
  });
});

describe("recordReadings", () => {
  it("logs starting values once, then only changes", () => {
    expect(recordReadings(db, [reading(washerBody(73))], "2026-11-28T03:01:05Z")).toBe(5);

    expect(changes(db)).toContainEqual({
      component: "main",
      capability: "samsungce.washerOperatingState",
      attribute: "remainingTime",
      value: "73",
      unit: "min",
      samsung_at: "2026-11-28T03:01:00Z",
      observed_at: "2026-11-28T03:01:05Z",
    });

    // The null attribute was never logged: the machine doesn't have that feature.
    expect(changes(db)).not.toContainEqual(expect.objectContaining({ attribute: "washingProgress" }));

    // Nothing changed: nothing written, however many polls.
    expect(recordReadings(db, [reading(washerBody(73))], "2026-11-28T03:01:15Z")).toBe(0);
    expect(recordReadings(db, [reading(washerBody(73))], "2026-11-28T03:01:25Z")).toBe(0);

    // Remaining time went up: one row, which is how an extended cycle shows up.
    expect(recordReadings(db, [reading(washerBody(81))], "2026-11-28T03:01:35Z")).toBe(1);
    expect(changes(db).at(-1)).toMatchObject({ attribute: "remainingTime", value: "81", observed_at: "2026-11-28T03:01:35Z" });
  });

  it("logs a failed read and a health change without touching the last known values", () => {
    recordReadings(db, [reading(washerBody(73))], "t1");

    expect(recordReadings(db, [failedReading()], "t2")).toBe(1);
    expect(changes(db).at(-1)).toMatchObject({ capability: "deviceRead", value: '"failed"' });

    // Reading again with the same values logs only that reads work again, and the new health.
    expect(recordReadings(db, [reading(washerBody(73), "OFFLINE")], "t3")).toBe(2);
    expect(changes(db).slice(-2)).toMatchObject([
      { capability: "deviceRead", value: '"ok"' },
      { capability: "deviceHealth", value: '"OFFLINE"' },
    ]);
  });

  it("keeps the machine numbering", () => {
    recordReadings(db, [reading(washerBody(73))], "t1");
    recordReadings(db, [reading(washerBody(72))], "t2");

    expect(db.prepare("SELECT device_id, kind, number, first_seen, last_seen FROM machines").all()).toEqual([
      { device_id: DEVICE_ID, kind: "washer", number: 1, first_seen: "t1", last_seen: "t2" },
    ]);
  });
});

describe("outages", () => {
  const outages = () => db.prepare("SELECT started_at, ended_at, reason FROM outages ORDER BY id").all();

  it("opens one outage per reason and closes it when data resumes", () => {
    startOutage(db, "no_token", "t1");
    startOutage(db, "no_token", "t2");
    startOutage(db, "rate_limited", "t3");
    endOutage(db, "t4");

    expect(outages()).toEqual([
      { started_at: "t1", ended_at: "t3", reason: "no_token" },
      { started_at: "t3", ended_at: "t4", reason: "rate_limited" },
    ]);

    expect(currentOutage(db)).toBeNull();
  });
});
