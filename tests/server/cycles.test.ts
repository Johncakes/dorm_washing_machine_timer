import { describe, expect, it } from "vitest";
import { openDatabase } from "@/lib/server/db";
import { type ChangeRow, cyclesFor, readUsageLog } from "@/lib/server/cycles";
import { recordReadings } from "@/lib/server/recorder";
import { DeviceStatusSchema, RawStatusSchema, normalizeStatus } from "@/lib/server/smartthings";

const WASHER = { kind: "washer" as const, id: 2 };
const OP = "samsungce.washerOperatingState";

/** A change seen at minute `minute` past 13:00 UTC, with Samsung's timestamp at the same time. */
const at = (minute: number) => new Date(Date.UTC(2026, 10, 28, 13, minute)).toISOString();

const change = (minute: number, capability: string, attribute: string, value: string | number): ChangeRow => ({
  capability,
  attribute,
  value: JSON.stringify(value),
  samsungAt: at(minute),
  observedAt: at(minute),
});

const state = (minute: number, value: string) => change(minute, OP, "operatingState", value);
const remaining = (minute: number, value: number) => change(minute, OP, "remainingTime", value);
const phase = (minute: number, value: string) => change(minute, OP, "washerJobPhase", value);
const progress = (minute: number, value: number) => change(minute, OP, "progress", value);

describe("cyclesFor", () => {
  it("follows a normal cycle from start to finish", () => {
    const [cycle, ...rest] = cyclesFor(WASHER, [
      state(0, "ready"),
      change(0, "samsungce.washerCycle", "washerCycle", "Table_02_Course_69"),
      remaining(0, 73),
      state(1, "running"),
      phase(1, "wash"),
      phase(30, "rinse"),
      phase(55, "spin"),
      progress(70, 100),
      phase(70, "finish"),
      state(71, "ready"),
    ]);

    expect(rest).toEqual([]);
    expect(cycle).toMatchObject({
      kind: "washer",
      id: 2,
      startedAt: at(1),
      startedBeforeLog: false,
      endedAt: at(71),
      finishedAt: at(70),
      outcome: "completed",
      course: "69",
      extendedMinutes: 0,
    });

    expect(cycle?.events.map((e) => e.kind)).toEqual(["start", "phase", "phase", "phase", "finish", "end"]);
    expect(cycle?.events.filter((e) => e.kind === "phase").map((e) => e.phase)).toEqual(["wash", "rinse", "spin"]);
  });

  it("records pauses, extensions and a stop midway", () => {
    const [cycle] = cyclesFor(WASHER, [
      state(0, "ready"),
      remaining(0, 73),
      state(1, "running"),
      remaining(10, 64),
      state(12, "paused"),
      state(15, "running"),
      remaining(20, 72),
      remaining(21, 71),
      progress(25, 40),
      remaining(25, 40),
      state(26, "ready"),
    ]);

    expect(cycle).toMatchObject({ outcome: "stopped", endedAt: at(26), finishedAt: null, extendedMinutes: 8, progress: 40 });
    expect(cycle?.events).toEqual([
      { at: at(1), kind: "start", phase: null, minutes: null },
      { at: at(12), kind: "pause", phase: null, minutes: null },
      { at: at(15), kind: "resume", phase: null, minutes: null },
      { at: at(20), kind: "extend", phase: null, minutes: 8 },
      { at: at(26), kind: "stop", phase: null, minutes: 40 },
    ]);
  });

  it("counts a ready with a minute left as completed, not stopped", () => {
    const [cycle] = cyclesFor(WASHER, [state(0, "ready"), state(1, "running"), remaining(40, 1), state(41, "ready")]);

    expect(cycle?.outcome).toBe("completed");
  });

  it("marks a cycle that was already running when logging began", () => {
    const [cycle] = cyclesFor(WASHER, [{ ...state(5, "running"), samsungAt: at(-30) }, remaining(5, 20)]);

    expect(cycle).toMatchObject({ startedAt: at(-30), startedBeforeLog: true, endedAt: null, outcome: "running" });
  });

  it("keeps a finished machine stuck on running as completed but open", () => {
    // Dryer 3 on 2026-11-28: finished, but never went back to ready.
    const [cycle] = cyclesFor({ kind: "dryer", id: 3 }, [
      change(0, "samsungce.dryerOperatingState", "operatingState", "ready"),
      change(1, "samsungce.dryerOperatingState", "operatingState", "running"),
      change(45, "samsungce.dryerOperatingState", "dryerJobState", "finished"),
    ]);

    expect(cycle).toMatchObject({ outcome: "completed", endedAt: null, finishedAt: at(45) });
  });

  it("uses the washer's phase over its job state", () => {
    const jobState = (minute: number, value: string) => change(minute, OP, "washerJobState", value);

    const [cycle] = cyclesFor(WASHER, [
      state(0, "ready"),
      state(1, "running"),
      phase(1, "wash"),
      jobState(1, "aIWash"),
      phase(30, "rinse"),
      jobState(31, "aIRinse"),
    ]);

    expect(cycle?.events.filter((e) => e.kind === "phase").map((e) => e.phase)).toEqual(["wash", "rinse"]);

    // A machine with only a job state still gets phases from it.
    const [other] = cyclesFor(WASHER, [state(0, "ready"), state(1, "running"), jobState(5, "aIRinse")]);
    expect(other?.events.map((e) => e.phase)).toEqual([null, "aIRinse"]);
  });

  it("ignores a timer reset in the poll where the cycle ends", () => {
    // The end and the next course's time arrive together; that is neither an extension nor a stop.
    const [cycle] = cyclesFor(WASHER, [
      state(0, "ready"),
      state(1, "running"),
      remaining(40, 2),
      remaining(41, 1),
      remaining(42, 73),
      state(42, "ready"),
    ]);

    expect(cycle).toMatchObject({ outcome: "completed", extendedMinutes: 0 });
    expect(cycle?.events.map((e) => e.kind)).toEqual(["start", "end"]);
  });

  it("marks a machine already finished when logging began", () => {
    const first = (row: ChangeRow) => ({ ...row, observedAt: at(90) });

    const [cycle] = cyclesFor({ kind: "dryer", id: 3 }, [
      first(change(1, "samsungce.dryerOperatingState", "operatingState", "running")),
      first(change(45, "samsungce.dryerOperatingState", "dryerJobState", "finished")),
      first(change(45, "samsungce.dryerOperatingState", "progress", 100)),
    ]);

    expect(cycle).toMatchObject({ startedAt: at(1), startedBeforeLog: true, outcome: "completed", finishedAt: at(45) });
  });

  it("doesn't let a finish from the previous cycle end the next one", () => {
    const [, second] = cyclesFor(WASHER, [
      state(0, "ready"),
      state(1, "running"),
      phase(40, "finish"),
      progress(40, 100),
      state(41, "ready"),
      state(60, "running"),
    ]);

    expect(second).toMatchObject({ startedAt: at(60), finishedAt: null, outcome: "running" });
  });

  it("takes back a finish when the machine keeps going", () => {
    // Dryer 1 on 2026-11-28: 100% at 18:13, then 38 more minutes of drying and progress back to 69%.
    const DRYER = "samsungce.dryerOperatingState";
    const dryer = (minute: number, attribute: string, value: string | number) => change(minute, DRYER, attribute, value);

    const [cycle] = cyclesFor({ kind: "dryer", id: 1 }, [
      dryer(0, "operatingState", "ready"),
      dryer(1, "operatingState", "running"),
      dryer(1, "dryerJobState", "aIDrying"),
      dryer(40, "remainingTime", 2),
      dryer(41, "progress", 100),
      dryer(41, "remainingTime", 40),
      dryer(42, "progress", 69),
      dryer(51, "remainingTime", 30),
    ]);

    expect(cycle).toMatchObject({ outcome: "running", finishedAt: null, endedAt: null, extendedMinutes: 38 });
    expect(cycle?.events.map((e) => e.kind)).toEqual(["start", "phase", "extend"]);
  });

  it("uses the older machineState only for machines without the newer capability", () => {
    const legacy = (minute: number, value: string) => change(minute, "washerOperatingState", "machineState", value);

    expect(cyclesFor(WASHER, [legacy(0, "stop"), legacy(1, "run"), legacy(20, "pause")])).toMatchObject([{ outcome: "paused" }]);

    // With the newer capability present, a stray older value doesn't start a cycle.
    expect(cyclesFor(WASHER, [state(0, "ready"), legacy(1, "run")])).toEqual([]);
  });

  it("notes when the machine drops offline mid-cycle", () => {
    const [cycle] = cyclesFor(WASHER, [
      state(0, "ready"),
      state(1, "running"),
      change(10, "deviceHealth", "state", "OFFLINE"),
      change(12, "deviceHealth", "state", "ONLINE"),
    ]);

    expect(cycle?.events.map((e) => e.kind)).toEqual(["start", "offline", "online"]);
  });
});

describe("readUsageLog", () => {
  const DEVICE = "0b3ccce9-6d58-fbc3-52ab-5dae2abb1ff4";
  const device = { kind: "washer" as const, id: 2, deviceId: DEVICE };

  const reading = (operatingState: string, remainingTime: number) => {
    const raw = RawStatusSchema.parse({
      components: {
        main: {
          [OP]: {
            operatingState: { value: operatingState },
            remainingTime: { value: remainingTime },
          },
        },
      },
    });

    return { device, raw, health: "ONLINE", state: normalizeStatus(device, DeviceStatusSchema.parse(raw), null) };
  };

  it("builds cycles from what the recorder stored, newest first, with outages", () => {
    const db = openDatabase(":memory:");
    recordReadings(db, [reading("ready", 73)], at(0));
    recordReadings(db, [reading("running", 73)], at(1));
    recordReadings(db, [reading("ready", 0)], at(50));
    recordReadings(db, [reading("running", 60)], at(55));
    db.prepare("INSERT INTO outages (started_at, ended_at, reason) VALUES (?, ?, ?)").run(at(20), at(22), "rate_limited");

    const log = readUsageLog(db, at(-60));

    expect(log.cycles.map((c) => [c.kind, c.id, c.startedAt, c.outcome])).toEqual([
      ["washer", 2, at(55), "running"],
      ["washer", 2, at(1), "completed"],
    ]);

    expect(log.outages).toEqual([{ startedAt: at(20), endedAt: at(22), reason: "rate_limited" }]);

    // Cycles that started before the window and ended are left out; the open one stays.
    expect(readUsageLog(db, at(53)).cycles.map((c) => c.startedAt)).toEqual([at(55)]);
  });
});
