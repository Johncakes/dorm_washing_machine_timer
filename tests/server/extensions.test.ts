import { describe, expect, it } from "vitest";
import type { LiveMachineState, MachineStatus } from "@/lib/laundry/types";
import { type Extension, applyExtensions, timeIncreases } from "@/lib/server/extensions";

const reading = (status: MachineStatus, remaining: number | null = null): LiveMachineState => ({
  kind: "washer",
  id: 1,
  status,
  remaining,
  extendedMinutes: 0,
  extendedTotalMinutes: 0,
  total: null,
  progress: null,
  course: "",
  online: true,
  healthKnown: true,
  checkedAt: "2026-11-28T08:00:00Z",
  updatedAt: null,
  completionTime: null,
  door: null,
  unopenedSinceStop: null,
  live: true,
});

/** Feeds readings one poll at a time and returns the extension the dashboard would show after each. */
function run(...readings: LiveMachineState[]): number[] {
  const tracked = new Map<string, Extension>();

  return readings.map((r) => applyExtensions(tracked, [r])[0]?.extendedMinutes ?? -1);
}

/** Like `run`, but returns the cycle's total extension (the detail view's "늘어난 시간") after each poll. */
function runTotal(...readings: LiveMachineState[]): number[] {
  const tracked = new Map<string, Extension>();

  return readings.map((r) => applyExtensions(tracked, [r])[0]?.extendedTotalMinutes ?? -1);
}

describe("applyExtensions total", () => {
  it("adds up every jump in the cycle while the latest shows only the last", () => {
    const polls = [reading("running", 73), reading("running", 72), reading("running", 80), reading("running", 79), reading("running", 85)];

    expect(runTotal(...polls)).toEqual([0, 0, 8, 8, 14]);
    expect(run(...polls)).toEqual([0, 0, 8, 8, 6]);
  });

  it("matches the latest for a single addition", () => {
    expect(runTotal(reading("running", 30), reading("running", 41), reading("running", 40))).toEqual([0, 11, 11]);
  });

  it("resets on a new cycle and keeps counting through pause and offline", () => {
    expect(
      runTotal(
        reading("running", 40),
        reading("running", 55),
        reading("paused"),
        reading("offline"),
        reading("running", 60),
        reading("ready"),
        reading("running", 70),
        reading("running", 74),
      ),
    ).toEqual([0, 15, 15, 15, 20, 0, 0, 4]);
  });

  it("continues from a restored total after a restart", () => {
    const tracked = new Map<string, Extension>([["washer-1", { active: true, remaining: null, minutes: 6, total: 14 }]]);
    const totals = [reading("running", 50), reading("running", 60)].map((r) => applyExtensions(tracked, [r])[0]);

    expect(totals.map((s) => [s?.extendedMinutes, s?.extendedTotalMinutes])).toEqual([
      [6, 14],
      [10, 24],
    ]);
  });
});

describe("applyExtensions", () => {
  it("shows only the latest jump when time is added more than once", () => {
    expect(
      run(reading("running", 73), reading("running", 72), reading("running", 80), reading("running", 79), reading("running", 85)),
    ).toEqual([0, 0, 8, 8, 6]);
  });

  it("shows a single addition's amount and keeps it while the countdown runs", () => {
    expect(
      run(reading("running", 30), reading("running", 29), reading("running", 41), reading("running", 40), reading("running", 39)),
    ).toEqual([0, 0, 12, 12, 12]);
  });

  it("starts a new cycle with no addition shown, then shows only that cycle's latest", () => {
    expect(
      run(
        reading("running", 40),
        reading("running", 55),
        reading("running", 60),
        reading("ready"),
        reading("running", 70),
        reading("running", 69),
        reading("running", 73),
      ),
    ).toEqual([0, 15, 5, 0, 0, 0, 4]);
  });

  it("ignores a one-minute wobble and counts across a pause", () => {
    expect(run(reading("running", 40), reading("running", 41), reading("paused"), reading("running", 50))).toEqual([0, 0, 0, 9]);
  });

  it("starts over after the machine is ready, but not when it drops offline", () => {
    // Offline keeps the count (the card just doesn't show it while offline).
    expect(run(reading("running", 40), reading("running", 50), reading("offline"), reading("running", 49))).toEqual([0, 10, 10, 10]);
    expect(run(reading("running", 40), reading("running", 50), reading("ready"), reading("running", 73))).toEqual([0, 10, 0, 0]);
  });
});

describe("timeIncreases", () => {
  it("reports how much a running cycle gained in one poll", () => {
    const tracked = new Map<string, Extension>();
    applyExtensions(tracked, [reading("running", 40)]);

    const before = new Map(tracked);
    const after = applyExtensions(tracked, [reading("running", 52)]);

    expect(timeIncreases(before, after)).toEqual([{ kind: "washer", id: 1, minutes: 12, remaining: 52 }]);
  });

  it("reports nothing for a countdown, a new cycle or a finish", () => {
    const tracked = new Map<string, Extension>();
    const first = applyExtensions(tracked, [reading("running", 40)]);

    // The first reading of a cycle starts it; it isn't an increase.
    expect(timeIncreases(new Map(), first)).toEqual([]);

    const before = new Map(tracked);
    expect(timeIncreases(before, applyExtensions(tracked, [reading("running", 39)]))).toEqual([]);
    expect(timeIncreases(new Map(tracked), applyExtensions(tracked, [reading("ready")]))).toEqual([]);
  });
});
