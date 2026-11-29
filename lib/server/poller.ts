import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { POLL_INTERVAL_MS, type LiveMachineState, type PollerStatus } from "@/lib/laundry/types";
import { isValidSessionKey, openText, sealText } from "./crypto";
import { databasePath, openDatabase, readMeta, writeMeta } from "./db";
import { DeviceEntrySchema, type DeviceEntry } from "./devices";
import { serverKey } from "./guard";
import { readUsageLog } from "./cycles";
import { type Extension, applyExtensions, machineKey, timeIncreases } from "./extensions";
import { type PushSender, type TimeIncrease, claimFinished, deliver, increaseJobs, vapidConfig, webPushSender } from "./push";
import { type KnownMachine, type OutageReason, currentOutage, endOutage, knownMachines, recordReadings, startOutage } from "./recorder";
import { UpstreamError, readMachines } from "./smartthings";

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

interface PollerState {
  db: DatabaseSync | null;
  token: string | null;
  /** When the current token was connected. It expires 24 hours after Samsung issued it, at the latest. */
  tokenSetAt: string | null;
  devices: DeviceEntry[];
  timer: ReturnType<typeof setInterval> | null;
  latest: { states: LiveMachineState[]; at: number } | null;
  pausedUntil: number;
  busy: boolean;
  /** Each machine's current cycle extension, keyed by kind and number. */
  extensions: Map<string, Extension>;
  /** Overrides how finished-cycle notifications go out; null uses Web Push with the configured VAPID keys. */
  pushSender: PushSender | null;
}

declare global {
  // On globalThis so the instrumentation hook and every route bundle share one poller.
  var __laundryPoller: PollerState | undefined;
}

const state: PollerState = (globalThis.__laundryPoller ??= {
  db: null,
  token: null,
  tokenSetAt: null,
  devices: [],
  timer: null,
  latest: null,
  pausedUntil: 0,
  busy: false,
  extensions: new Map(),
  pushSender: null,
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
  writeMeta(db, "devices", sealed ? JSON.stringify(state.devices) : null);
}

async function loadToken(db: DatabaseSync) {
  const key = persistentKey();
  const sealed = readMeta(db, "token");
  const setAt = readMeta(db, "token_set_at");

  if (!key || !sealed || !setAt || Date.parse(setAt) + TOKEN_LIFETIME_MS < Date.now()) return;

  const token = await openText(sealed, key, TOKEN_PURPOSE);
  const devices = z.array(DeviceEntrySchema).safeParse(JSON.parse(readMeta(db, "devices") ?? "[]"));

  if (!token || !devices.success || devices.data.length === 0) return;

  state.token = token;
  state.tokenSetAt = setAt;
  state.devices = devices.data;
}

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

  if (!state.token) {
    // An outage already open (say, the token expired) keeps its reason.
    logSafely((db) => {
      if (!currentOutage(db)) startOutage(db, "no_token", at);
    });

    return;
  }

  state.busy = true;

  try {
    const readings = await readMachines(state.token, state.devices);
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
    const jobs = [...increaseJobs(db, increases), ...claimFinished(db, states, at)];

    if (jobs.length > 0) void deliver(jobs, send);
  });
}

/**
 * Hands the poller a token that just connected, with the machines it found and
 * their first reading. Replaces any earlier token.
 */
export async function adoptToken(token: string, devices: readonly DeviceEntry[], states: LiveMachineState[]) {
  state.token = token;
  state.tokenSetAt = new Date().toISOString();
  state.devices = [...devices];
  state.pausedUntil = 0;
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

  return [...latest.states, ...disconnectedMachines(latest.states, now)];
}

/** A machine the log knows but the current token doesn't list, shown as disconnected. */
function disconnectedState(machine: KnownMachine, checkedAt: string): LiveMachineState {
  return {
    kind: machine.kind,
    id: machine.number,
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
    updatedAt: machine.lastSeen,
    completionTime: null,
    door: null,
    unopenedSinceStop: null,
    live: true,
  };
}

/**
 * Machines the log has read before that the current token no longer lists,
 * except where another machine now has the same number.
 */
function disconnectedMachines(states: readonly LiveMachineState[], now: number): LiveMachineState[] {
  const db = state.db;

  if (!db) return [];

  try {
    const polled = new Set(state.devices.map((device) => device.deviceId));
    const shown = new Set(states.map(machineKey));
    const checkedAt = new Date(now).toISOString();

    const result: LiveMachineState[] = [];

    for (const machine of knownMachines(db)) {
      const key = machineKey({ kind: machine.kind, id: machine.number });

      // One card per number: a polled machine, or the first disconnected one.
      if (polled.has(machine.deviceId) || shown.has(key)) continue;

      shown.add(key);
      result.push(disconnectedState(machine, checkedAt));
    }

    return result;
  } catch (error) {
    console.error("[laundry] could not read the known machines:", error);

    return [];
  }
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
    machineCount: state.devices.length,
  };
}

/** The usage log database, if it is open. */
export const usageLog = (): DatabaseSync | null => state.db;

/** Opens the log and starts polling. Safe to call again: a dev-server reload restarts the timer. */
export async function startPoller(path = databasePath()) {
  if (!state.db) {
    try {
      state.db = openDatabase(path);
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
    devices: [],
    timer: null,
    latest: null,
    pausedUntil: 0,
    busy: false,
    extensions: new Map(),
    pushSender: null,
  });
}

/** Test helper. Sends finished-cycle notifications through `send` instead of Web Push. */
export function usePushSender(send: PushSender) {
  state.pushSender = send;
}

/** Test helper. Uses `db` for logging without starting the timer. */
export function usePollerDatabase(db: DatabaseSync) {
  state.db = db;
}
