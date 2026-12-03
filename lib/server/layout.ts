import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { AREAS, MAX_SLOTS_PER_ROW, MAX_SLOT_ID, ROW_KINDS, defaultLayout, numberByPosition, rowSlots } from "@/lib/laundry/machines";
import { AdminSlotSchema } from "@/lib/laundry/schemas";
import type { AdminDevicesRequest, AdminSlot, LayoutSlot, MachineKind, SmartThingsMachine } from "@/lib/laundry/types";
import { readMeta, writeMeta } from "./db";
import { DEVICE_ID_PATTERN, type DeviceEntry } from "./devices";

/**
 * The admin-edited machine list ("layout"): which machines each area shows, in
 * what order, under what name, whether each is under maintenance, and which
 * SmartThings device each one reads. A slot's id stays the same through renames
 * and moves, so the usage log and notifications, which are keyed by kind and id,
 * keep following it.
 */

/** Set once a layout has been written, so an admin emptying the list doesn't bring the default back. */
const SAVED_KEY = "layout_saved";

const SlotRowSchema = z.object({
  kind: z.string(),
  id: z.number(),
  area: z.string(),
  name: z.string(),
  device_id: z.string().nullable(),
  maintenance: z.number(),
});

/** The default list with nothing linked. */
export const unlinkedLayout = (): AdminSlot[] => defaultLayout().map((slot) => ({ ...slot, deviceId: null }));

/** What anyone may see of a slot: everything but the device it reads. */
export const publicSlot = (slot: AdminSlot): LayoutSlot => ({
  id: slot.id,
  area: slot.area,
  kind: slot.kind,
  name: slot.name,
  maintenance: slot.maintenance,
});

/** The saved list, or null if none was ever saved. Rows that no longer fit the schema (say, an area that was removed) are skipped. */
export function readLayout(db: DatabaseSync): AdminSlot[] | null {
  if (readMeta(db, SAVED_KEY) === null) return null;

  const rows = z
    .array(SlotRowSchema)
    .parse(db.prepare("SELECT kind, id, area, name, device_id, maintenance FROM slots ORDER BY position").all());

  const slots: AdminSlot[] = [];

  for (const row of rows) {
    const slot = AdminSlotSchema.safeParse({
      id: row.id,
      area: row.area,
      kind: row.kind,
      name: row.name,
      deviceId: row.device_id,
      maintenance: row.maintenance !== 0,
    });

    if (slot.success) slots.push(slot.data);
  }

  return slots;
}

/** Replaces the saved list, and drops notification requests for machines that were removed. */
export function writeLayout(db: DatabaseSync, slots: readonly AdminSlot[]) {
  const insert = db.prepare("INSERT INTO slots (kind, id, area, position, name, device_id, maintenance) VALUES (?, ?, ?, ?, ?, ?, ?)");

  db.exec("BEGIN");

  try {
    db.exec("DELETE FROM slots");
    slots.forEach((slot, position) =>
      insert.run(slot.kind, slot.id, slot.area, position, slot.name, slot.deviceId, slot.maintenance ? 1 : 0),
    );
    db.exec(
      "DELETE FROM push_subscriptions WHERE NOT EXISTS (SELECT 1 FROM slots WHERE slots.kind = push_subscriptions.kind AND slots.id = push_subscriptions.number)",
    );
    writeMeta(db, SAVED_KEY, "1");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * The first list for a log that has none: the default, with the first area's
 * machines linked to the devices the log already knows by number, so an existing
 * setup keeps showing the same machines in the same places.
 */
export function seedLayout(known: readonly { kind: MachineKind; number: number; deviceId: string; lastSeen: string }[]): AdminSlot[] {
  const newestFirst = [...known].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  const used = new Set<string>();

  return unlinkedLayout().map((slot) => {
    const match = newestFirst.find((m) => m.kind === slot.kind && m.number === slot.id && !used.has(m.deviceId));

    if (!match) return slot;

    used.add(match.deviceId);

    return { ...slot, deviceId: match.deviceId };
  });
}

/**
 * Links machines a newly connected token found to the empty slots with their
 * automatic numbers ("Dryer 3" → dryer slot 3). Only machines that are new to
 * this server are linked, so a machine an admin unlinked or moved stays where
 * the admin put it.
 */
export function autoLink(layout: readonly AdminSlot[], found: readonly DeviceEntry[], known: ReadonlySet<string>): AdminSlot[] {
  const linked = new Set(layout.flatMap((slot) => (slot.deviceId === null ? [] : [slot.deviceId])));

  return layout.map((slot) => {
    if (slot.deviceId !== null) return slot;

    const match = found.find((d) => d.kind === slot.kind && d.id === slot.id && !linked.has(d.deviceId) && !known.has(d.deviceId));

    if (!match) return slot;

    linked.add(match.deviceId);

    return { ...slot, deviceId: match.deviceId };
  });
}

/** The machines to poll: linked slots whose device the token can read (all linked slots when that isn't known). */
export function polledDevices(layout: readonly AdminSlot[], readable: ReadonlySet<string> | null): DeviceEntry[] {
  const devices: DeviceEntry[] = [];

  for (const slot of layout)
    if (slot.deviceId !== null && (!readable || readable.has(slot.deviceId)))
      devices.push({ kind: slot.kind, id: slot.id, deviceId: slot.deviceId });

  return devices;
}

/** An edited list ready to save, or why it can't be. */
export type LayoutEdit = { ok: true; slots: AdminSlot[] } | { ok: false; message: string };

const fail = (message: string): LayoutEdit => ({ ok: false, message });

/**
 * Checks an admin's edited list and gives new slots ids. Existing slots keep
 * their id and kind; a new one gets the next id of its kind that the list and
 * the log have never used, so it starts with no history of its own.
 * Returns the list to save, or a message saying what is wrong.
 */
export function applyLayoutEdit(
  request: AdminDevicesRequest,
  current: readonly AdminSlot[],
  smartThings: readonly SmartThingsMachine[],
  loggedIds: Record<MachineKind, readonly number[]>,
): LayoutEdit {
  const byKey = new Map(current.map((slot) => [`${slot.kind}:${slot.id}`, slot]));
  const next: Record<MachineKind, number> = { washer: 0, dryer: 0 };

  for (const kind of ROW_KINDS) next[kind] = Math.max(0, ...loggedIds[kind]) + 1;

  for (const slot of current) next[slot.kind] = Math.max(next[slot.kind], slot.id + 1);

  const seenIds = new Set<string>();
  const seenDevices = new Set<string>();
  const result: AdminSlot[] = [];

  for (const edit of request.slots) {
    let id = edit.id;

    if (id === null) {
      id = next[edit.kind]++;

      if (id > MAX_SLOT_ID) return fail("더 이상 기기를 추가할 수 없어요.");
    } else {
      const existing = byKey.get(`${edit.kind}:${id}`);

      if (!existing) return fail("목록이 바뀌었어요. 페이지를 새로고침해 주세요.");
    }

    const key = `${edit.kind}:${id}`;

    if (seenIds.has(key)) return fail("같은 기기가 두 번 있어요. 페이지를 새로고침해 주세요.");

    seenIds.add(key);

    if (edit.deviceId !== null) {
      if (!DEVICE_ID_PATTERN.test(edit.deviceId)) return fail("SmartThings 기기를 다시 선택해 주세요.");

      if (seenDevices.has(edit.deviceId)) return fail("SmartThings 기기 하나는 한 칸에만 연결할 수 있어요.");

      seenDevices.add(edit.deviceId);

      const listed = smartThings.find((machine) => machine.deviceId === edit.deviceId);
      const unchanged = byKey.get(key)?.deviceId === edit.deviceId;

      // A device the token doesn't list can only stay where it already was.
      if (!listed && !unchanged) return fail("지금 어느 계정에도 없는 기기는 다른 칸으로 옮길 수 없어요.");

      if (listed && listed.kind !== edit.kind) return fail("세탁기에는 세탁기만, 건조기에는 건조기만 연결할 수 있어요.");
    }

    result.push({ id, area: edit.area, kind: edit.kind, name: edit.name, maintenance: edit.maintenance, deviceId: edit.deviceId });
  }

  for (const area of AREAS)
    for (const kind of ROW_KINDS)
      if (rowSlots(result, area.name, kind).length > MAX_SLOTS_PER_ROW) return fail(`한 줄에는 ${MAX_SLOTS_PER_ROW}대까지 둘 수 있어요.`);

  // Machines are numbered by their place in the row; a sent name is ignored.
  return { ok: true, slots: numberByPosition(result) };
}
