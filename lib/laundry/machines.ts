import type { LiveMachineState, Machine, MachineKind } from "./types";

export const MACHINES_PER_KIND = 5;

export const TOTAL_MACHINES = MACHINES_PER_KIND * 2;

/** Laundry areas, top to bottom (or left to right on very wide screens). */
export const AREAS = [
  { name: "다산", group: "남성" },
  { name: "율곡", group: "여성" },
] as const;

export type AreaName = (typeof AREAS)[number]["name"];

/**
 * Machines don't carry an area yet, so every connected machine is shown here and
 * the other area shows unconnected slots until the split is decided.
 */
export const LIVE_AREA: AreaName = "다산";

/**
 * The area a connected machine belongs to. Samsung doesn't say which building a
 * machine is in, so every connected machine is in LIVE_AREA for now; assigning
 * machines to the other area later only changes this function.
 */
export function areaOf(_machine: { kind: MachineKind; id: number }): AreaName {
  return LIVE_AREA;
}

/** Rows from top to bottom. */
export const ROW_KINDS: readonly MachineKind[] = ["dryer", "washer"];

/** Every machine before any connection: unknown status. */
export function unconnectedMachines(): Record<MachineKind, Machine[]> {
  const make = () => Array.from({ length: MACHINES_PER_KIND }, (_, i): Machine => ({ id: i + 1, status: "unknown" }));

  return { washer: make(), dryer: make() };
}

/** Real machines with each live reading slotted into its numbered place. */
export function withLiveMachines(live: readonly LiveMachineState[]): Record<MachineKind, Machine[]> {
  const machines = unconnectedMachines();

  for (const reading of live) {
    const slot = reading.id - 1;

    if (slot >= 0 && slot < MACHINES_PER_KIND) machines[reading.kind][slot] = reading;
  }

  return machines;
}
