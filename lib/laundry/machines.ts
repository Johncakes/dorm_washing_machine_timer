import type { LiveMachineState, Machine, MachineKind } from "./types";

export const MACHINES_PER_KIND = 5;

export const TOTAL_MACHINES = MACHINES_PER_KIND * 2;

/** Every machine before any connection: unknown status. */
export function unconnectedMachines(): Record<MachineKind, Machine[]> {
  const make = () => Array.from({ length: MACHINES_PER_KIND }, (_, i): Machine => ({ id: i + 1, status: "unknown" }));

  return { washer: make(), dryer: make() };
}

/**
 * Clearly labelled design examples showing every visual state.
 * These are not real readings and are hidden while a live session is connected.
 */
export const EXAMPLE_MACHINES: Record<MachineKind, Machine[]> = {
  washer: [
    { id: 1, status: "ready" },
    { id: 2, status: "running", remaining: 22, total: 60, progress: 63, course: "표준 세탁" },
    { id: 3, status: "ready" },
    { id: 4, status: "error" },
    { id: 5, status: "running", remaining: 100, total: 146, progress: 32, course: "무세제 통세척" },
  ],
  dryer: [
    { id: 1, status: "running", remaining: 16, total: 60, progress: 73, course: "표준 건조" },
    { id: 2, status: "ready" },
    { id: 3, status: "running", remaining: 42, total: 80, progress: 48, course: "이불 건조" },
    { id: 4, status: "offline" },
    { id: 5, status: "ready" },
  ],
};

/** Real machines with each live reading slotted into its numbered place. */
export function withLiveMachines(live: readonly LiveMachineState[]): Record<MachineKind, Machine[]> {
  const machines = unconnectedMachines();

  for (const reading of live) {
    const slot = reading.id - 1;

    if (slot >= 0 && slot < MACHINES_PER_KIND) machines[reading.kind][slot] = reading;
  }

  return machines;
}
