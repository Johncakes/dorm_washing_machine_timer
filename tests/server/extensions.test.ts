import { describe, expect, it } from "vitest";
import type { LiveMachineState, MachineStatus } from "@/lib/laundry/types";
import { type Extension, applyExtensions } from "@/lib/server/extensions";

const reading = (status: MachineStatus, remaining: number | null = null): LiveMachineState => ({
  kind: "washer",
  id: 1,
  status,
  remaining,
  extendedMinutes: 0,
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

describe("applyExtensions", () => {
  it("adds up jumps in remaining time during a cycle", () => {
    expect(
      run(reading("running", 73), reading("running", 72), reading("running", 80), reading("running", 79), reading("running", 85)),
    ).toEqual([0, 0, 8, 8, 14]);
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
