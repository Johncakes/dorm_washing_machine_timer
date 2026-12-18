import type { LayoutSlot, ListedMachine, LiveMachineState, Machine, MachineKind } from "./types";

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

/** Names every slot by its place in its row, top to bottom: the first washer of an area is "1". */
export function numberByPosition<S extends { area: AreaName; kind: MachineKind; name: string }>(layout: readonly S[]): S[] {
  const counts = new Map<string, number>();

  return layout.map((slot) => {
    const row = `${slot.area}:${slot.kind}`;
    const n = (counts.get(row) ?? 0) + 1;

    counts.set(row, n);

    return { ...slot, name: String(n) };
  });
}

/**
 * Links a SmartThings machine to the slot at `index`. A machine can only be in
 * one place: if another slot had it, that slot gets this slot's previous machine
 * (the two swap), or nothing if this slot had none.
 */
export function linkDevice<S extends { deviceId: string | null }>(slots: readonly S[], index: number, deviceId: string | null): S[] {
  const previous = slots[index]?.deviceId ?? null;

  return slots.map((slot, i) => {
    if (i === index) return { ...slot, deviceId };

    if (deviceId !== null && slot.deviceId === deviceId) return { ...slot, deviceId: previous };

    return slot;
  });
}

/**
 * Moves the slot `id` of one row to `index` within that row (dragging a card),
 * leaving every other row where it was.
 */
export function moveInRow<S extends { id: number | null; area: AreaName; kind: MachineKind }>(
  slots: readonly S[],
  area: AreaName,
  kind: MachineKind,
  id: number,
  index: number,
): S[] {
  const row = rowSlots(slots, area, kind);
  const from = row.findIndex((slot) => slot.id === id);

  if (from === -1) return [...slots];

  const moved = row.toSpliced(from, 1);

  moved.splice(Math.max(0, Math.min(index, moved.length)), 0, row[from]);

  let next = 0;

  return slots.map((slot) => (slot.area === area && slot.kind === kind ? moved[next++] : slot));
}

/** The SmartThings machines of one kind, alphabetical with numbers in order ("Washer 2" before "Washer 10"), unnamed ones last. */
export function machinesOfKind(smartThings: readonly ListedMachine[], kind: MachineKind): ListedMachine[] {
  return smartThings
    .filter((machine) => machine.kind === kind)
    .toSorted((a, b) =>
      a.label === null || b.label === null
        ? Number(a.label === null) - Number(b.label === null)
        : a.label.localeCompare(b.label, "ko", { numeric: true, sensitivity: "base" }),
    );
}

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
