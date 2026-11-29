import "server-only";
import type { LiveMachineState, MachineKind } from "@/lib/laundry/types";

/**
 * Tracks the time each machine's current cycle has gained. Same rule as the usage
 * log (`cycles.ts`): while a machine is running or paused, remaining time jumping up
 * by more than a minute is an extension. The dashboard card's "+N분 추가" shows only
 * the most recent extension; the detail view's "늘어난 시간" shows the cycle's total.
 * A machine back at ready starts over; offline or unreadable keeps the cycle going.
 */
export interface Extension {
  /** In a cycle (running or paused). */
  active: boolean;
  /** Last remaining time seen in this cycle. */
  remaining: number | null;
  /** Minutes added by the most recent extension in this cycle. */
  minutes: number;
  /** Minutes added by all extensions in this cycle. */
  total: number;
}

const idle: Extension = { active: false, remaining: null, minutes: 0, total: 0 };

export const machineKey = (machine: { kind: MachineKind; id: number }) => `${machine.kind}-${machine.id}`;

/** The tracking after one more reading of a machine. */
export function nextExtension(previous: Extension | undefined, reading: LiveMachineState): Extension {
  if (reading.status === "ready") return idle;

  if (reading.status !== "running" && reading.status !== "paused") return previous ?? idle;

  // Remaining time is only reported while running; a pause keeps the last value.
  const remaining = reading.remaining ?? previous?.remaining ?? null;

  if (!previous?.active) return { active: true, remaining, minutes: previous?.minutes ?? 0, total: previous?.total ?? 0 };

  const jump = remaining !== null && previous.remaining !== null && remaining > previous.remaining + 1 ? remaining - previous.remaining : 0;

  return { active: true, remaining, minutes: jump > 0 ? jump : previous.minutes, total: previous.total + jump };
}

/**
 * Machines whose cycle gained time between `before` (the tracking ahead of a
 * poll) and `after` (its readings with extensions applied), with how much.
 */
export function timeIncreases(
  before: ReadonlyMap<string, Extension>,
  after: readonly LiveMachineState[],
): { kind: MachineKind; id: number; minutes: number; remaining: number | null }[] {
  return after.flatMap((reading) => {
    const previous = before.get(machineKey(reading));
    const added = previous?.active ? reading.extendedTotalMinutes - previous.total : 0;

    return added > 0 ? [{ kind: reading.kind, id: reading.id, minutes: added, remaining: reading.remaining }] : [];
  });
}

/**
 * Updates `tracked` with a poll's readings and returns the readings with each
 * machine's `extendedMinutes` (latest) and `extendedTotalMinutes` filled in.
 */
export function applyExtensions(tracked: Map<string, Extension>, readings: readonly LiveMachineState[]): LiveMachineState[] {
  return readings.map((reading) => {
    const key = machineKey(reading);
    const next = nextExtension(tracked.get(key), reading);
    tracked.set(key, next);

    return { ...reading, extendedMinutes: next.active ? next.minutes : 0, extendedTotalMinutes: next.active ? next.total : 0 };
  });
}
