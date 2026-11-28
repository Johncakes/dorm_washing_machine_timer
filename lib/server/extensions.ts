import "server-only";
import type { LiveMachineState, MachineKind } from "@/lib/laundry/types";

/**
 * Tracks the latest time each machine's current cycle has gained, for the dashboard's
 * "+N분 추가". Same rule as the usage log (`cycles.ts`): while a machine is running
 * or paused, remaining time jumping up by more than a minute is an extension. The
 * dashboard shows only the most recent extension, not the running total (the usage
 * log keeps the total). A machine back at ready starts over; offline or unreadable
 * keeps the cycle going.
 */
export interface Extension {
  /** In a cycle (running or paused). */
  active: boolean;
  /** Last remaining time seen in this cycle. */
  remaining: number | null;
  /** Minutes added by the most recent extension in this cycle. */
  minutes: number;
}

export const machineKey = (machine: { kind: MachineKind; id: number }) => `${machine.kind}-${machine.id}`;

/** The tracking after one more reading of a machine. */
export function nextExtension(previous: Extension | undefined, reading: LiveMachineState): Extension {
  if (reading.status === "ready") return { active: false, remaining: null, minutes: 0 };

  if (reading.status !== "running" && reading.status !== "paused") return previous ?? { active: false, remaining: null, minutes: 0 };

  // Remaining time is only reported while running; a pause keeps the last value.
  const remaining = reading.remaining ?? previous?.remaining ?? null;

  if (!previous?.active) return { active: true, remaining, minutes: previous?.minutes ?? 0 };

  const jump = remaining !== null && previous.remaining !== null && remaining > previous.remaining + 1 ? remaining - previous.remaining : 0;

  return { active: true, remaining, minutes: jump > 0 ? jump : previous.minutes };
}

/**
 * Updates `tracked` with a poll's readings and returns the readings with each
 * machine's `extendedMinutes` filled in.
 */
export function applyExtensions(tracked: Map<string, Extension>, readings: readonly LiveMachineState[]): LiveMachineState[] {
  return readings.map((reading) => {
    const key = machineKey(reading);
    const next = nextExtension(tracked.get(key), reading);
    tracked.set(key, next);

    return { ...reading, extendedMinutes: next.active ? next.minutes : 0 };
  });
}
