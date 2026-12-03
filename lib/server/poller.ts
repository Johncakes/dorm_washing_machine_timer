import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { SmartThingsMachineSchema } from "@/lib/laundry/schemas";
import {
  POLL_INTERVAL_MS,
  type AdminSlot,
  type LayoutSlot,
  type LiveMachineState,
  type MachineKind,
  type PollerStatus,
  type SmartThingsMachine,
} from "@/lib/laundry/types";
import { isValidSessionKey, openText, sealText } from "./crypto";
import { databasePath, openDatabase, readMeta, writeMeta } from "./db";
import type { DeviceEntry } from "./devices";
import { autoLink, polledDevices, publicSlot, readLayout, seedLayout, unlinkedLayout, writeLayout } from "./layout";
import { serverKey } from "./guard";
import { readUsageLog } from "./cycles";
import { type Extension, applyExtensions, machineKey, timeIncreases } from "./extensions";
import { type PushSender, type TimeIncrease, claimFinished, deliver, increaseJobs, vapidConfig, webPushSender } from "./push";
import { type OutageReason, currentOutage, endOutage, knownMachines, pruneLog, recordReadings, startOutage } from "./recorder";
import { UpstreamError, listMachines, readMachines } from "./smartthings";

/**
 * Reads every machine on a fixed schedule, whether or not anyone has the dashboard
 * open, and logs what changed. The token comes from the last successful connect and
 * is kept encrypted in the database so a restart doesn't lose it. Samsung personal
 * tokens last 24 hours, so it has to be replaced daily.
 */

const TOKEN_PURPOSE = "laundry-poller-token/v1";
const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** A reading is reused by the dashboard only while it is this fresh. */
const SNAPSHOT_MAX_AGE_MS = POLL_INTERVAL_MS * 2;

/** Without a good poll for this long before startup, the server was down. */
const RESTART_GAP_MS = POLL_INTERVAL_MS * 3;

const PLAN_PAUSE_MS = 5 * 60_000;

/** How often old usage-log rows are deleted. */
const PRUNE_INTERVAL_MS = 60 * 60_000;

interface PollerState {
  db: DatabaseSync | null;
  token: string | null;
  /** When the current token was connected. It expires 24 hours after Samsung issued it, at the latest. */
  tokenSetAt: string | null;
  /** The washers and dryers the token found when it was connected. */
  smartThings: SmartThingsMachine[];
  /** The token whose machine names were last fetched again, so it happens once per token. */
  namesFetchedFor: string | null;
  /** The admin-edited machine list. */
  layout: AdminSlot[];
  timer: ReturnType<typeof setInterval> | null;
  latest: { states: LiveMachineState[]; at: number } | null;
  pausedUntil: number;
  busy: boolean;
  /** Each machine's current cycle extension, keyed by kind and number. */
  extensions: Map<string, Extension>;
  /** Overrides how finished-cycle notifications go out; null uses Web Push with the configured VAPID keys. */
  pushSender: PushSender | null;
  /** When old usage-log rows were last deleted. */
  prunedAt: number;
}

declare global {
  // On globalThis so the instrumentation hook and every route bundle share one poller.
  var __laundryPoller: PollerState | undefined;
}

const state: PollerState = (globalThis.__laundryPoller ??= {
  db: null,
  token: null,
  tokenSetAt: null,
  smartThings: [],
  namesFetchedFor: null,
  layout: unlinkedLayout(),
  timer: null,
  latest: null,
  pausedUntil: 0,
  busy: false,
  extensions: new Map(),
  pushSender: null,
  prunedAt: 0,
});

/** The configured key, or null. A temporary per-process key is useless after a restart, so the token isn't stored with one. */
function persistentKey(): string | null {
  const key = process.env.LAUNDRY_SESSION_KEY;

  return isValidSessionKey(key) && key === serverKey() ? key : null;
}

async function saveToken(db: DatabaseSync) {
  const key = persistentKey();
  const sealed = key && state.token ? await sealText(state.token, key, TOKEN_PURPOSE) : null;

  writeMeta(db, "token", sealed);
  writeMeta(db, "token_set_at", sealed ? state.tokenSetAt : null);
  writeMeta(db, "smartthings", sealed ? JSON.stringify(state.smartThings) : null);
}

async function loadToken(db: DatabaseSync) {
  const key = persistentKey();
  const sealed = readMeta(db, "token");
  const setAt = readMeta(db, "token_set_at");

  if (!key || !sealed || !setAt || Date.parse(setAt) + TOKEN_LIFETIME_MS < Date.now()) return;

  const token = await openText(sealed, key, TOKEN_PURPOSE);

  if (!token) return;

  // Older versions stored numbered devices under "devices", without names.
  const stored = readMeta(db, "smartthings") ?? readMeta(db, "devices") ?? "[]";
  const machines = z.array(StoredMachineSchema).safeParse(JSON.parse(stored));

  state.token = token;
  state.tokenSetAt = setAt;
  state.smartThings = machines.success ? machines.data : [];
}

const StoredMachineSchema = SmartThingsMachineSchema.extend({
  label: z
    .string()
    .nullish()
    .transform((label) => label ?? null),
});

/** The saved machine list, or a first one built from the machines the log already knows. */
function loadLayout(db: DatabaseSync) {
  const saved = readLayout(db);

  if (saved) {
    state.layout = saved;

    return;
  }

  state.layout = seedLayout(knownMachines(db));
  writeLayout(db, state.layout);
}

/** Device IDs the token can read, or null when that isn't known (say, a token stored without its list). */
function readableDevices(): Set<string> | null {
  return state.smartThings.length > 0 ? new Set(state.smartThings.map((machine) => machine.deviceId)) : null;
}

/** The machines each poll reads. */
const polled = (): DeviceEntry[] => polledDevices(state.layout, readableDevices());

function forgetToken(reason: OutageReason) {
  state.token = null;
  state.tokenSetAt = null;
  state.latest = null;

  if (state.db) {
    void saveToken(state.db);
    startOutage(state.db, reason, new Date().toISOString());
  }
}

/** Logging problems are reported but never stop the dashboard from getting readings. */
function logSafely(work: (db: DatabaseSync) => void) {
  if (!state.db) return;

  try {
    work(state.db);
  } catch (error) {
    console.error("[laundry] usage log write failed:", error);
  }
}

function failureReason(status: number): OutageReason {
  if (status === 402) return "plan_required";

  if (status === 429) return "rate_limited";

  return "upstream_error";
}

/** One poll. Skipped while a previous one is still running or after a rate limit. */
export async function pollOnce(now = Date.now()) {
  if (state.busy || now < state.pausedUntil) return;

  const at = new Date(now).toISOString();

  if (now - state.prunedAt >= PRUNE_INTERVAL_MS) {
    state.prunedAt = now;
    logSafely((db) => pruneLog(db, now));
  }

  if (!state.token) {
    // An outage already open (say, the token expired) keeps its reason.
    logSafely((db) => {
      if (!currentOutage(db)) startOutage(db, "no_token", at);
    });

    return;
  }

  state.busy = true;

  try {
    const devices = polled();

    // Nothing linked yet: a good poll with no machines in it.
    if (devices.length === 0) {
      state.latest = { states: [], at: now };
      logSafely((db) => {
        endOutage(db, at);
        writeMeta(db, "last_poll_ok", at);
      });

      return;
    }

    const readings = await readMachines(state.token, devices);
    const observedAt = readings[0]?.state.checkedAt ?? at;
    const before = new Map(state.extensions);

    const states = applyExtensions(
      state.extensions,
      readings.map((reading) => reading.state),
    );

    state.latest = { states, at: Date.parse(observedAt) };

    logSafely((db) => {
      recordReadings(db, readings, observedAt);
      endOutage(db, observedAt);
      writeMeta(db, "last_poll_ok", observedAt);
    });

    notifySubscribers(states, timeIncreases(before, states), observedAt);
  } catch (error) {
    const failure = error instanceof UpstreamError ? error : new UpstreamError(503);

    if (failure.status === 401) {
      forgetToken("token_expired");

      return;
    }

    if (failure.status === 429) state.pausedUntil = now + failure.retryAfter * 1000;

    if (failure.status === 402) state.pausedUntil = now + PLAN_PAUSE_MS;

    logSafely((db) => startOutage(db, failureReason(failure.status), at));
  } finally {
    state.busy = false;
  }
}

/**
 * Sends the "finished" notifications for machines this poll read as ready, and
 * "time went up" ones for machines that gained time. Runs in the background so a
 * slow push service never delays the next poll.
 */
function notifySubscribers(states: readonly LiveMachineState[], increases: readonly TimeIncrease[], at: string) {
  const config = vapidConfig();
  const send = state.pushSender ?? (config ? webPushSender(config) : null);

  if (!send) return;

  logSafely((db) => {
    const jobs = [
      ...increaseJobs(db, increases),
      ...claimFinished(db, states, at, (machine) => state.layout.find((slot) => slot.kind === machine.kind && slot.id === machine.id)),
    ];

    if (jobs.length > 0) void deliver(jobs, send);
  });
}

/** A machine a token found: its automatic number from `numberMachines`, if it got one, and its SmartThings name. */
type FoundMachine = Pick<DeviceEntry, "kind" | "deviceId"> & { id?: number; label?: string | null };

const numbered = (found: readonly FoundMachine[]): DeviceEntry[] =>
  found.flatMap(({ kind, deviceId, id }) => (id === undefined ? [] : [{ kind, deviceId, id }]));

/** Device IDs the usage log has read before. */
function knownDevices(): Set<string> {
  try {
    return new Set(state.db ? knownMachines(state.db).map((machine) => machine.deviceId) : []);
  } catch (error) {
    console.error("[laundry] could not read the known machines:", error);

    return new Set();
  }
}

/** The machines a token that found `found` would poll, with new machines linked. */
export function devicesFor(found: readonly FoundMachine[]): DeviceEntry[] {
  return polledDevices(autoLink(state.layout, numbered(found), knownDevices()), new Set(found.map((device) => device.deviceId)));
}

/**
 * Hands the poller a token that just connected, with the machines it found
 * (numbered, with their SmartThings names where known) and the first reading of
 * `devicesFor(found)`. Replaces any earlier token. Machines new to this server
 * are linked to the empty slots with their numbers.
 */
export async function adoptToken(token: string, found: readonly FoundMachine[], states: LiveMachineState[]) {
  state.token = token;
  state.tokenSetAt = new Date().toISOString();
  state.smartThings = found.map((device) => ({ kind: device.kind, deviceId: device.deviceId, label: device.label ?? null }));
  state.pausedUntil = 0;

  const linked = autoLink(state.layout, numbered(found), knownDevices());

  if (linked.some((slot, i) => slot.deviceId !== state.layout[i]?.deviceId)) {
    state.layout = linked;
    logSafely((db) => writeLayout(db, linked));
  }

  state.latest = { states: applyExtensions(state.extensions, states), at: Date.now() };

  if (state.db) await saveToken(state.db).catch((error) => console.error("[laundry] could not store the token:", error));
}

/**
 * The poller's latest reading, while the poller is running and the reading is
 * from the last two poll intervals. Otherwise null: the dashboard shows Offline.
 */
export function currentReading(now = Date.now()): LiveMachineState[] | null {
  const latest = state.latest;

  if (!state.timer || !state.token || !latest || now - latest.at > SNAPSHOT_MAX_AGE_MS) return null;

  return [...latest.states, ...disconnectedMachines(now)];
}

/** A linked machine the current token doesn't list, shown as disconnected. */
function disconnectedState(slot: { kind: MachineKind; id: number }, lastSeen: string | null, checkedAt: string): LiveMachineState {
  return {
    kind: slot.kind,
    id: slot.id,
    status: "disconnected",
    remaining: null,
    extendedMinutes: 0,
    extendedTotalMinutes: 0,
    total: null,
    progress: null,
    course: "SmartThings에서 더 이상 읽을 수 없어요",
    online: false,
    healthKnown: false,
    checkedAt,
    updatedAt: lastSeen,
    completionTime: null,
    door: null,
    unopenedSinceStop: null,
    live: true,
  };
}

/** Slots linked to a device the current token no longer lists (say, someone registered it to their own account). */
function disconnectedMachines(now: number): LiveMachineState[] {
  const readable = readableDevices();

  if (!readable) return [];

  const checkedAt = new Date(now).toISOString();
  let lastSeen = new Map<string, string>();

  try {
    if (state.db) lastSeen = new Map(knownMachines(state.db).map((machine) => [machine.deviceId, machine.lastSeen]));
  } catch (error) {
    console.error("[laundry] could not read the known machines:", error);
  }

  const result: LiveMachineState[] = [];

  for (const slot of state.layout)
    if (slot.deviceId !== null && !readable.has(slot.deviceId))
      result.push(disconnectedState(slot, lastSeen.get(slot.deviceId) ?? null, checkedAt));

  return result;
}

/** When the token stops working at the latest: 24 hours after Samsung issued it, which was no later than when it was connected. */
export function tokenExpiresBy(): string | null {
  return state.tokenSetAt ? new Date(Date.parse(state.tokenSetAt) + TOKEN_LIFETIME_MS).toISOString() : null;
}

/** What the server knows about its own polling, for the admin page. */
export function pollerStatus(now = Date.now()): PollerStatus {
  return {
    polling: state.token !== null,
    live: currentReading(now) !== null,
    logging: state.db !== null,
    tokenSetAt: state.tokenSetAt,
    tokenExpiresBy: tokenExpiresBy(),
    machineCount: state.token ? polled().length : 0,
  };
}

/** The machine list as anyone sees it. */
export const publicLayout = (): LayoutSlot[] => state.layout.map(publicSlot);

/** The machine list with each slot's SmartThings device, for the admin page. */
export const adminLayout = (): AdminSlot[] => [...state.layout];

/**
 * Lists the token's machines again when some have no SmartThings name, which
 * happens for a token connected before names were kept. Once per token, so a
 * machine that really has no name doesn't cost a request on every admin visit.
 */
export async function fetchMissingNames() {
  const token = state.token;

  if (!token || state.namesFetchedFor === token) return;

  if (state.smartThings.length > 0 && state.smartThings.every((machine) => machine.label !== null)) return;

  state.namesFetchedFor = token;

  try {
    const found = await listMachines(token);

    if (found.length === 0 || state.token !== token) return;

    state.smartThings = found;

    if (state.db) await saveToken(state.db);
  } catch (error) {
    console.error("[laundry] could not fetch the SmartThings machine names:", error);
  }
}

/** The washers and dryers the current token found. */
export const smartThingsMachines = (): SmartThingsMachine[] => (state.token ? [...state.smartThings] : []);

/** True when an admin marked this machine as under maintenance. */
export const underMaintenance = (machine: { kind: MachineKind; id: number }) =>
  state.layout.some((slot) => slot.kind === machine.kind && slot.id === machine.id && slot.maintenance);

/**
 * Saves an edited machine list and polls right away. Readings from the last poll
 * stay only for slots that still read the same device, so nothing shows another
 * machine's state in the meantime.
 */
export function replaceLayout(slots: readonly AdminSlot[]) {
  const before = new Map(polled().map((device) => [machineKey(device), device.deviceId]));

  if (state.db) writeLayout(state.db, slots);

  state.layout = [...slots];

  const after = new Map(polled().map((device) => [machineKey(device), device.deviceId]));

  if (state.latest) {
    const states = state.latest.states.filter((reading) => {
      const key = machineKey(reading);

      return before.has(key) && before.get(key) === after.get(key);
    });

    state.latest = { ...state.latest, states };
  }

  void pollOnce();
}

/** The usage log database, if it is open. */
export const usageLog = (): DatabaseSync | null => state.db;

/** Opens the log and starts polling. Safe to call again: a dev-server reload restarts the timer. */
export async function startPoller(path = databasePath()) {
  if (!state.db) {
    try {
      state.db = openDatabase(path);
      loadLayout(state.db);
    } catch (error) {
      console.error(`[laundry] could not open the usage log at ${path}; polling continues without logging:`, error);
    }
  }

  const db = state.db;

  // Pick up extensions of cycles still going, so a restart doesn't reset "+N분 추가".
  logSafely((log) => {
    const since = new Date().toISOString();

    for (const cycle of readUsageLog(log, since).cycles)
      if (cycle.endedAt === null && cycle.outcome !== "completed")
        state.extensions.set(machineKey(cycle), {
          active: true,
          remaining: null,
          minutes: cycle.events.findLast((e) => e.kind === "extend")?.minutes ?? 0,
          total: cycle.extendedMinutes,
        });
  });

  if (db && !state.token) await loadToken(db).catch((error) => console.error("[laundry] could not load the stored token:", error));

  logSafely((log) => {
    const lastOk = readMeta(log, "last_poll_ok");

    // An outage already open (say, no token) simply continues through the downtime.
    if (lastOk && !currentOutage(log) && Date.now() - Date.parse(lastOk) > RESTART_GAP_MS) startOutage(log, "server_stopped", lastOk);
  });

  if (state.timer) clearInterval(state.timer);

  state.timer = setInterval(() => void pollOnce(), POLL_INTERVAL_MS);
  state.timer.unref();
  void pollOnce();
}

/** Test helper. Stops the timer and forgets everything, closing the database. */
export function resetPoller() {
  if (state.timer) clearInterval(state.timer);

  state.db?.close();
  Object.assign(state, {
    db: null,
    token: null,
    tokenSetAt: null,
    smartThings: [],
    namesFetchedFor: null,
    layout: unlinkedLayout(),
    timer: null,
    latest: null,
    pausedUntil: 0,
    busy: false,
    extensions: new Map(),
    pushSender: null,
    prunedAt: 0,
  });
}

/** Test helper. Sends finished-cycle notifications through `send` instead of Web Push. */
export function usePushSender(send: PushSender) {
  state.pushSender = send;
}

/** Test helper. Uses `db` for logging without starting the timer. */
export function usePollerDatabase(db: DatabaseSync) {
  state.db = db;
  loadLayout(db);
}
