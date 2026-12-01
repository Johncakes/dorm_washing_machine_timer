import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { OUTAGE_REASONS } from "@/lib/laundry/schemas";
import type { DeviceReading, RawStatus } from "./smartthings";

// --- What gets logged ---------------------------------------------------------
// Everything Samsung reports, minus capabilities that never say anything about a
// laundry cycle (firmware, Wi-Fi, detergent auto-refill, hub details) and
// attributes that only list what a machine supports.

const IGNORED_CAPABILITIES = new Set([
  "ocf",
  "sec.wifiConfiguration",
  "sec.diagnosticsInformation",
  "sec.smartthingsHub",
  "samsungce.softwareUpdate",
  "samsungce.softwareVersion",
  "samsungce.deviceIdentification",
  "samsungce.driverVersion",
  "custom.disabledCapabilities",
  "custom.energyType",
  "samsungce.energyPlanner",
  "demandResponseLoadControl",
  "samsungce.quickControl",
  "samsungce.audioVolumeLevel",
  "samsungce.welcomeMessage",
  "logTrigger",
  "execute",
  "samsungce.washerCyclePreset",
  "samsungce.dryerCyclePreset",
  "samsungce.washerLabelScanCyclePreset",
  "samsungce.dryerLabelScanCyclePreset",
  "samsungce.deviceApplicationsAndSettings",
  "samsungce.detergentOrder",
  "samsungce.softenerOrder",
  "samsungce.detergentAutoReplenishment",
  "samsungce.softenerAutoReplenishment",
  "samsungce.detergentState",
  "samsungce.softenerState",
  "samsungce.autoDispenseDetergent",
  "samsungce.autoDispenseSoftener",
  "samsungce.flexibleAutoDispenseDetergent",
]);

/** `remainingTimeStr` repeats `remainingTime` as "01:13"; `referenceTable` only names the course table. */
const IGNORED_ATTRIBUTES = new Set(["remainingTimeStr", "referenceTable"]);

const isLogged = (capability: string, attribute: string) =>
  !IGNORED_CAPABILITIES.has(capability) &&
  !IGNORED_ATTRIBUTES.has(attribute) &&
  !attribute.startsWith("supported") &&
  !attribute.startsWith("available");

/** Pseudo-capabilities for facts that come from outside the status body. */
export const HEALTH = { component: "main", capability: "deviceHealth", attribute: "state" } as const;
export const READ_RESULT = { component: "main", capability: "deviceRead", attribute: "result" } as const;

/** One attribute value, flattened out of a reading. `value` is JSON text. */
export interface Observation {
  component: string;
  capability: string;
  attribute: string;
  value: string;
  unit: string | null;
  samsungAt: string | null;
}

/** Flattens one reading into the attributes worth logging, including health and whether the read worked. */
export function observations(reading: Pick<DeviceReading, "raw" | "health" | "state">): Observation[] {
  const result: Observation[] = [];

  const add = (key: { component: string; capability: string; attribute: string }, value: string) =>
    result.push({ ...key, value: JSON.stringify(value), unit: null, samsungAt: null });

  add(READ_RESULT, reading.raw ? "ok" : "failed");

  if (reading.health) add(HEALTH, reading.health);

  const components: RawStatus["components"] = reading.raw?.components ?? {};

  for (const [component, capabilities] of Object.entries(components)) {
    for (const [capability, attributes] of Object.entries(capabilities)) {
      for (const [attribute, reported] of Object.entries(attributes)) {
        if (!reported || !isLogged(capability, attribute)) continue;

        result.push({
          component,
          capability,
          attribute,
          value: JSON.stringify(reported.value ?? null),
          unit: reported.unit ?? null,
          samsungAt: reported.timestamp ?? null,
        });
      }
    }
  }

  return result;
}

// --- Writing --------------------------------------------------------------------

const keyOf = (o: Pick<Observation, "component" | "capability" | "attribute">) => `${o.component}\u0000${o.capability}\u0000${o.attribute}`;

const StateRowSchema = z.object({ component: z.string(), capability: z.string(), attribute: z.string(), value: z.string() });

/** Runs `work` in one transaction, so a poll is logged completely or not at all. */
function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN");

  try {
    const result = work();
    db.exec("COMMIT");

    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Logs one poll. For each machine, writes a change row for every attribute whose
 * value differs from the last one stored, and nothing for the rest. An attribute
 * seen for the first time is logged once as its starting value, unless it is null
 * (most nulls are features the machine doesn't have). Returns how many changes were written.
 */
export function recordReadings(db: DatabaseSync, readings: readonly DeviceReading[], observedAt: string): number {
  const selectState = db.prepare("SELECT component, capability, attribute, value FROM attribute_state WHERE device_id = ?");

  const upsertState = db.prepare(`
    INSERT INTO attribute_state (device_id, component, capability, attribute, value, samsung_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (device_id, component, capability, attribute) DO UPDATE SET value = excluded.value, samsung_at = excluded.samsung_at
  `);

  const insertChange = db.prepare(`
    INSERT INTO attribute_changes (device_id, component, capability, attribute, value, unit, samsung_at, observed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const upsertMachine = db.prepare(`
    INSERT INTO machines (device_id, kind, number, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (device_id) DO UPDATE SET kind = excluded.kind, number = excluded.number, last_seen = excluded.last_seen
  `);

  return transaction(db, () => {
    let written = 0;

    for (const reading of readings) {
      const { deviceId, kind, id } = reading.device;
      upsertMachine.run(deviceId, kind, id, observedAt, observedAt);

      const previous = new Map(
        z
          .array(StateRowSchema)
          .parse(selectState.all(deviceId))
          .map((row) => [keyOf(row), row.value]),
      );

      for (const o of observations(reading)) {
        const before = previous.get(keyOf(o));

        if (before === o.value || (before === undefined && o.value === "null")) continue;

        insertChange.run(deviceId, o.component, o.capability, o.attribute, o.value, o.unit, o.samsungAt, observedAt);
        upsertState.run(deviceId, o.component, o.capability, o.attribute, o.value, o.samsungAt);
        written++;
      }
    }

    return written;
  });
}

// --- Known machines ---------------------------------------------------------------

const KnownMachineRowSchema = z.object({
  device_id: z.string(),
  kind: z.enum(["washer", "dryer"]),
  number: z.number(),
  last_seen: z.string(),
});

/** A machine the log has read at some point, with when it was last read. */
export interface KnownMachine {
  deviceId: string;
  kind: "washer" | "dryer";
  number: number;
  lastSeen: string;
}

/** Every machine the log has ever read. */
export function knownMachines(db: DatabaseSync): KnownMachine[] {
  return z
    .array(KnownMachineRowSchema)
    .parse(db.prepare("SELECT device_id, kind, number, last_seen FROM machines").all())
    .map((row) => ({ deviceId: row.device_id, kind: row.kind, number: row.number, lastSeen: row.last_seen }));
}

// --- Outages --------------------------------------------------------------------

/** Why there is no data for a stretch of time. */
export type OutageReason = (typeof OUTAGE_REASONS)[number];

const OpenOutageSchema = z.object({ id: z.number(), reason: z.string() });

/** The outage still in progress, if any. */
export function currentOutage(db: DatabaseSync) {
  const row = OpenOutageSchema.safeParse(
    db.prepare("SELECT id, reason FROM outages WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1").get(),
  );

  return row.success ? row.data : null;
}

/** Marks that data stopped at `at`. A different reason closes the current outage and starts a new one. */
export function startOutage(db: DatabaseSync, reason: OutageReason, at: string) {
  const open = currentOutage(db);

  if (open?.reason === reason) return;

  transaction(db, () => {
    if (open) db.prepare("UPDATE outages SET ended_at = ? WHERE id = ?").run(at, open.id);

    db.prepare("INSERT INTO outages (started_at, reason) VALUES (?, ?)").run(at, reason);
  });
}

/** Marks that data resumed at `at`. */
export function endOutage(db: DatabaseSync, at: string) {
  db.prepare("UPDATE outages SET ended_at = ? WHERE ended_at IS NULL").run(at);
}

// --- Retention ----------------------------------------------------------------

/** How long the usage log keeps changes and outages. */
export const LOG_RETENTION_DAYS = 30;

/**
 * Deletes changes and finished outages older than LOG_RETENTION_DAYS. Each attribute
 * keeps its newest change from before the cutoff, so cycle building still knows the
 * state a machine was in when the kept window starts.
 */
export function pruneLog(db: DatabaseSync, now = Date.now()) {
  const cutoff = new Date(now - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  return transaction(db, () => ({
    changes: Number(
      db
        .prepare(
          `DELETE FROM attribute_changes
           WHERE observed_at < ?
             AND id NOT IN (
               SELECT MAX(id) FROM attribute_changes
               WHERE observed_at < ?
               GROUP BY device_id, component, capability, attribute
             )`,
        )
        .run(cutoff, cutoff).changes,
    ),
    outages: Number(db.prepare("DELETE FROM outages WHERE ended_at IS NOT NULL AND ended_at < ?").run(cutoff).changes),
  }));
}
