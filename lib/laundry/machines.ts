import type { LayoutSlot, LiveMachineState, Machine, MachineKind } from "./types";

/** Machines per kind in each area before an admin edits the list. */
export const MACHINES_PER_KIND = 5;

/** Slot ids run 1–99 per kind, across all areas. */
export const MAX_SLOT_ID = 99;

/** At most this many machines of one kind in one area. */
export const MAX_SLOTS_PER_ROW = 12;

/** Longest machine name: it has to fit in the card's header bar. */
export const MAX_NAME_LENGTH = 8;

/** Laundry areas, top to bottom (or left to right on very wide screens). */
export const AREAS = [
  { name: "다산", group: "남성" },
  { name: "율곡", group: "여성" },
] as const;

export type AreaName = (typeof AREAS)[number]["name"];

export const AREA_NAMES = [AREAS[0].name, AREAS[1].name] as const;

/** Rows from top to bottom. */
export const ROW_KINDS: readonly MachineKind[] = ["dryer", "washer"];

/**
 * The machine list before an admin edits it: five of each kind per area, named
 * 1–5. The first area gets ids 1–5 (the numbers machines had before the list
 * was editable), the next 6–10, and so on.
 */
export function defaultLayout(): LayoutSlot[] {
  return AREAS.flatMap((area, a) =>
    ROW_KINDS.flatMap((kind) =>
      Array.from({ length: MACHINES_PER_KIND }, (_, i): LayoutSlot => ({
        id: a * MACHINES_PER_KIND + i + 1,
        area: area.name,
        kind,
        name: String(i + 1),
        maintenance: false,
      })),
    ),
  );
}

/** The slots of one row, in their saved order. */
export const rowSlots = <S extends { area: AreaName; kind: MachineKind }>(layout: readonly S[], area: AreaName, kind: MachineKind): S[] =>
  layout.filter((slot) => slot.area === area && slot.kind === kind);

/** The most machines in any one row, so every row's cards are the same size. */
export function widestRow(layout: readonly LayoutSlot[]): number {
  let widest = 0;

  for (const area of AREAS) for (const kind of ROW_KINDS) widest = Math.max(widest, rowSlots(layout, area.name, kind).length);

  return widest;
}

/** A slot as the dashboard draws it: its live reading if it has one, otherwise an unconnected machine. */
export function slotMachine(slot: LayoutSlot, live: readonly LiveMachineState[]): Machine {
  const reading = live.find((machine) => machine.kind === slot.kind && machine.id === slot.id);

  return { ...(reading ?? { id: slot.id, status: "unknown" }), name: slot.name, maintenance: slot.maintenance };
}
