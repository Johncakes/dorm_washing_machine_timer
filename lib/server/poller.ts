import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { SmartThingsMachineSchema } from "@/lib/laundry/schemas";
import { MAX_ACCOUNTS } from "@/lib/laundry/schemas";
import {
  POLL_INTERVAL_MS,
  type AccountStatus,
  type AdminSlot,
  type LayoutSlot,
  type ListedMachine,
  type LiveMachineState,
  type LiveResponse,
  type MachineKind,
  type MachineStatus,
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
import {
  EXPIRY_WARNING_MS,
  LiveWatch,
  type LostToken,
  REFRESH_ALERT_AFTER_MS,
  alertAdmin,
  backLivePayload,
  expiringPayload,
  lostTokenPayload,
  offlinePayload,
  refreshFailingPayload,
} from "./alerts";
import {
  type PushPayload,
  type PushSender,
  type TimeIncrease,
  claimFinished,
  deliver,
  increaseJobs,
  vapidConfig,
  webPushSender,
} from "./push";
import { type OutageReason, currentOutage, endOutage, knownMachines, pruneLog, recordReadings, startOutage } from "./recorder";
import { etagOf } from "./responses";
import { type Grant, type WebhookEvent, oauthConfig, refreshGrant, subscribeToMachines } from "./oauth";
import {
  type DeviceReading,
  type DeviceSnapshot,
  UpstreamError,
  listMachines,
  readAllDevices,
  readMachines,
  readingsFromSnapshots,
  relabelDevice,
} from "./smartthings";

/**
 * Reads every machine on a fixed schedule, whether or not anyone has the dashboard
 * open, and logs what changed. It can read with several SmartThings accounts: each
 * linked machine is read with the first account whose token works and lists it, so
 * accounts that see the same machines back each other up. Tokens are kept encrypted
 * in the database so a restart doesn't lose them. Samsung personal tokens last 24
 * hours, so each has to be replaced daily.
 */

const TOKEN_PURPOSE = "laundry-poller-token/v1";
const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** A reading is reused by the dashboard only while it is this fresh. */
const SNAPSHOT_MAX_AGE_MS = POLL_INTERVAL_MS * 2;

/** Without a good poll for this long before startup, the server was down. */
const RESTART_GAP_MS = POLL_INTERVAL_MS * 3;

const PLAN_PAUSE_MS = 5 * 60_000;

/**
 * An OAuth account rereads every machine with one call this often once webhook
 * events are arriving (about 8,600 calls a month), and every minute until then.
 * Between rereads its machines come from the last reread plus the events since.
 */
export const EVENT_RESYNC_MS = 5 * 60_000;
export const FALLBACK_RESYNC_MS = 60_000;

/** An OAuth access token is renewed this long before it runs out. */
const REFRESH_MARGIN_MS = 30 * 60_000;

/** SmartThings allows only so many subscriptions per app; a dorm has at most ten machines. */
const MAX_SUBSCRIBED = 20;

const OAUTH_PURPOSE = "laundry-poller-oauth/v1";

/** What an OAuth account keeps besides its access token. */
type OAuthState = Omit<Grant, "accessToken">;

/** How often old usage-log rows are deleted. */
const PRUNE_INTERVAL_MS = 60 * 60_000;

/** One SmartThings account the poller reads with. */
interface Account {
  id: number;
  /** An admin-given name; the token doesn't say which Samsung account it belongs to. */
  name: string;
  /** Null once it expired or was never stored. */
  token: string | null;
  /** When the current token was connected. It expires 24 hours after Samsung issued it, at the latest. */
  tokenSetAt: string | null;
  /** The washers and dryers the token found when it was connected. Kept after the token expires. */
  machines: SmartThingsMachine[];
  /** No requests with this token before this time (rate limit or plan). */
  pausedUntil: number;
  /** The token whose machine names were last fetched again, so it happens once per token. */
  namesFetchedFor: string | null;
  /** Set when the account was connected by signing in to Samsung (OAuth): its token renews itself. */
  oauth: OAuthState | null;
  /** OAuth only: the last full reread, updated by webhook events since. */
  snapshots: Map<string, DeviceSnapshot>;
  /** OAuth only: when `snapshots` was last reread from Samsung (ms), 0 for never. */
  syncedAt: number;
  /** OAuth only: the device ids its webhook subscriptions cover, null until they are made. */
  subscribedTo: string | null;
  /** OAuth only: a token refresh in flight, so two polls never spend the same single-use refresh token. */
  refreshing: Promise<void> | null;
}

interface PollerState {
  db: DatabaseSync | null;
  accounts: Account[];
  /** The admin-edited machine list. */
  layout: AdminSlot[];
  timer: ReturnType<typeof setInterval> | null;
  latest: { states: LiveMachineState[]; at: number } | null;
  busy: boolean;
  /** Each machine's current cycle extension, keyed by kind and number. */
  extensions: Map<string, Extension>;
  /** Overrides how finished-cycle notifications go out; null uses Web Push with the configured VAPID keys. */
  pushSender: PushSender | null;
  /** When old usage-log rows were last deleted. */
  prunedAt: number;
  /** The last `GET /api/laundry/live` body built, reused while its inputs are the same. */
  liveMemo: { key: string; snapshot: LiveSnapshot } | null;
  /** When a webhook event or target confirmation last arrived (ms), null for never: until then events can't be relied on. */
  webhookSeenAt: number | null;
  /** Whether the dashboard is Live, for the admin's Offline alert. */
  liveWatch: LiveWatch;
  /** Per account: the token its expiry warning went out for. */
  expiryWarned: Map<number, string>;
  /** Per account: since when renewing its Samsung sign-in keeps failing (ms), and whether the admin was told. */
  refreshFailing: Map<number, { since: number; alerted: boolean }>;
  /** Per account: the failure its reads are running into now, already printed. */
  readFailures: Map<number, string>;
}

declare global {
  // On globalThis so the instrumentation hook and every route bundle share one poller.
  var __laundryPoller: PollerState | undefined;
}

const state: PollerState = (globalThis.__laundryPoller ??= {
  db: null,
  accounts: [],
  layout: unlinkedLayout(),
  timer: null,
  latest: null,
  busy: false,
  extensions: new Map(),
  pushSender: null,
  prunedAt: 0,
  liveMemo: null,
  webhookSeenAt: null,
  liveWatch: new LiveWatch(),
  expiryWarned: new Map(),
  refreshFailing: new Map(),
  readFailures: new Map(),
});

/** The configured key, or null. A temporary per-process key is useless after a restart, so the token isn't stored with one. */
function persistentKey(): string | null {
  const key = process.env.LAUNDRY_SESSION_KEY;

  return isValidSessionKey(key) && key === serverKey() ? key : null;
}

const AccountRowSchema = z.object({
  id: z.number(),
  name: z.string(),
  token: z.string().nullable(),
  token_set_at: z.string().nullable(),
  machines: z.string(),
  oauth: z.string().nullable(),
});

const OAuthStateSchema = z.object({ refreshToken: z.string().min(1), expiresAt: z.number(), installedAppId: z.string() });

/** Stores one account, its token encrypted. Without a lasting key the token isn't stored, so the account comes back expired. */
async function saveAccount(db: DatabaseSync, account: Account) {
  const key = persistentKey();
  const sealed = key && account.token ? await sealText(account.token, key, TOKEN_PURPOSE) : null;
  const oauth = key && sealed && account.oauth ? await sealText(JSON.stringify(account.oauth), key, OAUTH_PURPOSE) : null;

  db.prepare(
    `INSERT INTO accounts (id, name, token, token_set_at, machines, oauth) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, token = excluded.token, token_set_at = excluded.token_set_at,
       machines = excluded.machines, oauth = excluded.oauth`,
  ).run(account.id, account.name, sealed, sealed ? account.tokenSetAt : null, JSON.stringify(account.machines), oauth);
}

function saveAccountSafely(account: Account) {
  if (state.db) void saveAccount(state.db, account).catch((error) => console.error("[laundry] could not store the account:", error));
}

/** The stored accounts, with each token that is still within its 24 hours and opens with the current key. */
async function loadAccounts(db: DatabaseSync): Promise<Account[]> {
  const key = persistentKey();

  const rows = z
    .array(AccountRowSchema)
    .parse(db.prepare("SELECT id, name, token, token_set_at, machines, oauth FROM accounts ORDER BY id").all());

  const accounts: Account[] = [];

  for (const row of rows) {
    const opened = key && row.oauth ? await openText(row.oauth, key, OAUTH_PURPOSE) : null;
    const oauthState = opened ? OAuthStateSchema.safeParse(JSON.parse(opened)) : null;
    const oauth = oauthState?.success ? oauthState.data : null;
    // An OAuth token past its time is still kept: the refresh token renews it before the next read.
    const fresh = oauth !== null || (row.token_set_at !== null && Date.parse(row.token_set_at) + TOKEN_LIFETIME_MS >= Date.now());
    const token = key && row.token && fresh ? await openText(row.token, key, TOKEN_PURPOSE) : null;
    const machines = z.array(StoredMachineSchema).safeParse(JSON.parse(row.machines));

    accounts.push({
      id: row.id,
      name: row.name,
      token,
      tokenSetAt: token ? row.token_set_at : null,
      machines: machines.success ? machines.data : [],
      pausedUntil: 0,
      namesFetchedFor: null,
      ...oauthFields(token ? oauth : null),
    });
  }

  return accounts;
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

/** The OAuth part of a new or renewed account. */
const oauthFields = (oauth: OAuthState | null) => ({
  oauth,
  snapshots: new Map<string, DeviceSnapshot>(),
  syncedAt: 0,
  subscribedTo: null,
  refreshing: null,
});

const hasToken = () => state.accounts.some((account) => account.token !== null);

const lists = (account: Account, deviceId: string) => account.machines.some((machine) => machine.deviceId === deviceId);

/** Can read now: has a token and isn't waiting out a rate limit. */
const ready = (account: Account, now: number) => account.token !== null && now >= account.pausedUntil;

/** One poll's work: the machines grouped by the account that reads them, and those whose only accounts are waiting. */
interface PollPlan {
  groups: { account: Account; devices: DeviceEntry[] }[];
  waiting: DeviceEntry[];
}

function plan(now: number): PollPlan {
  const groups = new Map<Account, DeviceEntry[]>();
  const waiting: DeviceEntry[] = [];

  for (const device of polledDevices(state.layout, null)) {
    // A machine two accounts can see is read by the OAuth one: its reads come from events, not per-machine calls.
    const reader =
      state.accounts.find((account) => account.oauth && ready(account, now) && lists(account, device.deviceId)) ??
      state.accounts.find((account) => ready(account, now) && lists(account, device.deviceId));

    if (reader) groups.set(reader, [...(groups.get(reader) ?? []), device]);
    else if (state.accounts.some((account) => account.token !== null && lists(account, device.deviceId))) waiting.push(device);
  }

  return { groups: [...groups].map(([account, devices]) => ({ account, devices })), waiting };
}

/** The machines the poller reads right now, across all accounts. */
const polled = (now = Date.now()): DeviceEntry[] => plan(now).groups.flatMap((group) => group.devices);

/** Drops an account's token after Samsung refused it, and tells the admin. With no token left anywhere, the dashboard goes Offline. */
function forgetToken(account: Account, reason: OutageReason, why: LostToken = account.oauth ? "login" : "token") {
  if (account.token !== null) notifyAdmin(lostTokenPayload(account, why));

  state.refreshFailing.delete(account.id);
  account.token = null;
  account.tokenSetAt = null;
  Object.assign(account, oauthFields(null));
  saveAccountSafely(account);

  if (hasToken()) return;

  state.latest = null;
  logSafely((db) => startOutage(db, reason, new Date().toISOString()));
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

/** Renews an OAuth account's access token when it is about to run out. Throws a 401 when Samsung refuses the refresh token. */
async function refreshIfDue(account: Account, now: number, force = false) {
  const oauth = account.oauth;

  if (!oauth || (!force && oauth.expiresAt - now > REFRESH_MARGIN_MS)) return;

  const config = oauthConfig();

  // Without the app's credentials the token can't be renewed; it is used until Samsung refuses it.
  if (!config) return;

  account.refreshing ??= (async () => {
    try {
      const { accessToken, ...rest } = await refreshGrant(config, oauth.refreshToken, now).catch((error) => {
        noteRefreshFailure(account, error instanceof UpstreamError ? error.status : 503, now);
        throw error;
      });

      state.refreshFailing.delete(account.id);

      account.token = accessToken;
      account.tokenSetAt = new Date(now).toISOString();
      account.oauth = rest;

      // The old refresh token no longer works, so the new one must be kept before anything else.
      if (state.db) await saveAccount(state.db, account);
    } finally {
      account.refreshing = null;
    }
  })();

  await account.refreshing;
}

/**
 * Counts a failed renewal. A refusal needs no alert here: the token is dropped and
 * that alerts. Anything else (Samsung down, a timeout) is retried every poll, so the
 * admin hears about it only once it has kept failing for a while.
 */
function noteRefreshFailure(account: Account, status: number, now: number) {
  if (status === 401) return;

  const failing = state.refreshFailing.get(account.id) ?? { since: now, alerted: false };

  state.refreshFailing.set(account.id, failing);

  if (failing.alerted || now - failing.since < REFRESH_ALERT_AFTER_MS) return;

  failing.alerted = true;
  notifyAdmin(refreshFailingPayload(account));
}

/** How long an OAuth account's reread is trusted before the next one. */
const resyncInterval = (account: Account) =>
  state.webhookSeenAt !== null && account.subscribedTo !== null ? EVENT_RESYNC_MS : FALLBACK_RESYNC_MS;

/** Points the account's webhook subscriptions at its machines, when they changed. Failures only delay the switch to slow rereads. */
async function subscribeIfNeeded(account: Account) {
  const token = account.token;
  const installedAppId = account.oauth?.installedAppId;
  const deviceIds = account.machines.map((machine) => machine.deviceId).slice(0, MAX_SUBSCRIBED);
  const key = deviceIds.join(",");

  if (!token || !installedAppId || account.subscribedTo === key) return;

  try {
    await subscribeToMachines(token, installedAppId, deviceIds);
    account.subscribedTo = key;
  } catch (error) {
    console.error("[laundry] could not subscribe to SmartThings events:", error);
  }
}

/** An OAuth account's machines: from its snapshots, rereading them all in one call when they are due. */
async function readOAuthGroup(account: Account, devices: DeviceEntry[], now: number): Promise<DeviceReading[]> {
  await refreshIfDue(account, now);

  if (now - account.syncedAt >= resyncInterval(account)) {
    try {
      account.snapshots = await readAllDevices(account.token ?? "");
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.status !== 401 || !account.oauth) throw error;

      // Refused before its time (revoked, or the clock is off): renew once and try again.
      await refreshIfDue(account, now, true);
      account.snapshots = await readAllDevices(account.token ?? "");
    }

    account.syncedAt = now;
    void subscribeIfNeeded(account);
  }

  return readingsFromSnapshots(devices, account.snapshots, new Date(now).toISOString());
}

/** Reads one account's machines, returning the failure instead of throwing so the other accounts still count. */
async function readGroup(account: Account, devices: DeviceEntry[], now: number): Promise<DeviceReading[] | UpstreamError> {
  try {
    if (account.oauth) return await readOAuthGroup(account, devices, now);

    return await readMachines(account.token ?? "", devices);
  } catch (error) {
    noteReadFailure(account, error);

    return error instanceof UpstreamError ? error : new UpstreamError(503);
  }
}

/** Prints why an account's read failed, once per run of the same failure rather than every poll. */
function noteReadFailure(account: Account, cause: unknown) {
  const reason = String(cause);

  if (state.readFailures.get(account.id) === reason) return;

  state.readFailures.set(account.id, reason);
  console.error(`[laundry] could not read the machines of ${account.name}:`, cause);
}

/** Applies a token-wide failure to its account: forgets an expired token, pauses after a rate limit or plan error. */
function handleFailure(account: Account, failure: UpstreamError, now: number) {
  if (failure.status === 401) forgetToken(account, "token_expired");

  if (failure.status === 429) account.pausedUntil = now + failure.retryAfter * 1000;

  if (failure.status === 402) account.pausedUntil = now + PLAN_PAUSE_MS;
}

/** States from the last poll for these machines that are still fresh, so a machine whose account missed one poll doesn't flicker. */
function carriedStates(devices: readonly DeviceEntry[], now: number): LiveMachineState[] {
  const keys = new Set(devices.map(machineKey));

  return (state.latest?.states ?? []).filter(
    (reading) => keys.has(machineKey(reading)) && now - Date.parse(reading.checkedAt) <= SNAPSHOT_MAX_AGE_MS,
  );
}

/** One poll, then the admin alerts that depend on it. */
export async function pollOnce(now = Date.now()) {
  await poll(now);
  watchForAlerts(now);
}

/** One poll. Skipped while a previous one is still running. Each account's machines are read with its own token, in parallel. */
async function poll(now: number) {
  if (state.busy) return;

  const at = new Date(now).toISOString();

  if (now - state.prunedAt >= PRUNE_INTERVAL_MS) {
    state.prunedAt = now;
    logSafely((db) => pruneLog(db, now));
  }

  if (!hasToken()) {
    // An outage already open (say, the token expired) keeps its reason.
    logSafely((db) => {
      if (!currentOutage(db)) startOutage(db, "no_token", at);
    });

    return;
  }

  const { groups, waiting } = plan(now);

  if (groups.length === 0) {
    // Every account that could read a machine is waiting out a rate limit: keep the last reading and the open outage.
    if (waiting.length > 0) return;

    // Nothing linked that any account can read: a good poll with no machines in it.
    state.latest = { states: [], at: now };
    logSafely((db) => {
      endOutage(db, at);
      writeMeta(db, "last_poll_ok", at);
    });

    return;
  }

  state.busy = true;

  try {
    const results = await Promise.all(groups.map((group) => readGroup(group.account, group.devices, now)));
    const readings: DeviceReading[] = [];
    const missed = [...waiting];
    let firstFailure: UpstreamError | null = null;

    results.forEach((result, i) => {
      const group = groups[i];

      if (!group) return;

      if (result instanceof UpstreamError) {
        firstFailure ??= result;
        missed.push(...group.devices);
        handleFailure(group.account, result, now);
      } else {
        state.readFailures.delete(group.account.id);
        readings.push(...result);
      }
    });

    if (readings.length === 0) {
      const failure = firstFailure ?? new UpstreamError(503);

      // An expired token already logged its outage once no other token was left.
      if (failure.status !== 401 || hasToken()) logSafely((db) => startOutage(db, failureReason(failure.status), at));

      return;
    }

    const observedAt = readings[0]?.state.checkedAt ?? at;
    const before = new Map(state.extensions);

    const states = applyExtensions(
      state.extensions,
      readings.map((reading) => reading.state),
    );

    state.latest = { states: [...states, ...carriedStates(missed, now)], at: Date.parse(observedAt) };

    logSafely((db) => {
      recordReadings(db, readings, observedAt);
      endOutage(db, observedAt);
      writeMeta(db, "last_poll_ok", observedAt);
    });

    notifySubscribers(states, timeIncreases(before, states), observedAt);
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

/** Sends an admin alert in the background, when push is set up and the log is open. */
function notifyAdmin(payload: PushPayload) {
  const config = vapidConfig();
  const send = state.pushSender ?? (config ? webPushSender(config) : null);
  const db = state.db;

  if (!send || !db) return;

  void alertAdmin(db, payload, send).catch((error) => console.error("[laundry] admin alert failed:", error));
}

/** Tells the admin when the dashboard has been Offline a while or is back, and when a pasted token is about to run out. */
function watchForAlerts(now: number) {
  const change = state.liveWatch.observe(usableLatest(now) !== null, now);

  if (change === "live") notifyAdmin(backLivePayload());

  if (change === "offline") {
    let reason: string | null = null;

    logSafely((db) => (reason = currentOutage(db)?.reason ?? null));
    notifyAdmin(offlinePayload(reason));
  }

  for (const account of state.accounts) {
    if (account.oauth || !account.token || !account.tokenSetAt) continue;

    const left = Date.parse(account.tokenSetAt) + TOKEN_LIFETIME_MS - now;

    if (left > EXPIRY_WARNING_MS || state.expiryWarned.get(account.id) === account.tokenSetAt) continue;

    state.expiryWarned.set(account.id, account.tokenSetAt);
    notifyAdmin(expiringPayload(account, Math.floor(left / 60_000)));
  }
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

/** Why a token couldn't be adopted. */
export class AccountError extends Error {
  constructor(readonly code: "NO_ACCOUNT" | "TOO_MANY_ACCOUNTS") {
    super(code);
  }
}

/** The account a new token goes to: the given one, or a new one when no id is given. */
function targetAccount(accountId: number | undefined, name: string | undefined): Account {
  if (accountId !== undefined) {
    const account = state.accounts.find((candidate) => candidate.id === accountId);

    if (!account) throw new AccountError("NO_ACCOUNT");

    return account;
  }

  if (state.accounts.length >= MAX_ACCOUNTS) throw new AccountError("TOO_MANY_ACCOUNTS");

  const id = Math.max(0, ...state.accounts.map((account) => account.id)) + 1;

  const account: Account = {
    id,
    name: name ?? `계정 ${id}`,
    token: null,
    tokenSetAt: null,
    machines: [],
    pausedUntil: 0,
    namesFetchedFor: null,
    ...oauthFields(null),
  };

  state.accounts.push(account);

  return account;
}

/**
 * Hands the poller a token that just connected, with the machines it found
 * (numbered, with their SmartThings names where known) and the first reading of
 * `devicesFor(found)`. With `accountId` it renews that account's token; without,
 * it adds an account. Machines new to this server are linked to the empty slots
 * with their numbers. Returns the account's id.
 */
export async function adoptToken(
  token: string,
  found: readonly FoundMachine[],
  states: LiveMachineState[],
  { accountId, name, grant }: { accountId?: number; name?: string; grant?: Grant } = {},
): Promise<number> {
  const account = targetAccount(accountId, name);

  const oauth: OAuthState | null = grant
    ? { refreshToken: grant.refreshToken, expiresAt: grant.expiresAt, installedAppId: grant.installedAppId }
    : null;

  Object.assign(account, oauthFields(oauth));
  account.token = token;
  account.tokenSetAt = new Date().toISOString();
  account.machines = found.map((device) => ({ kind: device.kind, deviceId: device.deviceId, label: device.label ?? null }));
  account.pausedUntil = 0;

  if (name !== undefined) account.name = name;

  const linked = autoLink(state.layout, numbered(found), knownDevices());

  if (linked.some((slot, i) => slot.deviceId !== state.layout[i]?.deviceId)) {
    state.layout = linked;
    logSafely((db) => writeLayout(db, linked));
  }

  // This account's first reading replaces what the poller had for those machines; the rest stay while fresh.
  const now = Date.now();
  const fresh = applyExtensions(state.extensions, states);
  const replaced = new Set(fresh.map(machineKey));

  const others = (state.latest?.states ?? []).filter(
    (reading) => !replaced.has(machineKey(reading)) && now - Date.parse(reading.checkedAt) <= SNAPSHOT_MAX_AGE_MS,
  );

  state.latest = { states: [...fresh, ...others], at: now };

  if (state.db) await saveAccount(state.db, account).catch((error) => console.error("[laundry] could not store the token:", error));

  return account.id;
}

/** Renames an account. False when there is no such account. */
export function renameAccount(accountId: number, name: string): boolean {
  const account = state.accounts.find((candidate) => candidate.id === accountId);

  if (!account) return false;

  account.name = name;
  saveAccountSafely(account);

  return true;
}

/** Removes an account and forgets its token. Machines only it could read show as disconnected. False when there is no such account. */
export function removeAccount(accountId: number): boolean {
  const index = state.accounts.findIndex((candidate) => candidate.id === accountId);

  if (index < 0) return false;

  state.accounts.splice(index, 1);
  logSafely((db) => db.prepare("DELETE FROM accounts WHERE id = ?").run(accountId));

  if (!hasToken()) state.latest = null;

  void pollOnce();

  return true;
}

/**
 * The poller's latest reading, while the poller is running and the reading is
 * from the last two poll intervals. Otherwise null: the dashboard shows Offline.
 */
export function currentReading(now = Date.now()): LiveMachineState[] | null {
  const latest = usableLatest(now);

  return latest ? [...latest.states, ...unreadMachines(latest.states, now)] : null;
}

/** The latest poll while it is usable (see `currentReading`), else null. */
function usableLatest(now: number): PollerState["latest"] {
  const latest = state.latest;

  if (!state.timer || !hasToken() || !latest || now - latest.at > SNAPSHOT_MAX_AGE_MS) return null;

  return latest;
}

/** The `/api/laundry/live` body as JSON text, with the ETag that identifies what residents see in it. */
export interface LiveSnapshot {
  text: string;
  etag: string;
}

const identities = new WeakMap<NonNullable<PollerState["latest"]> | AdminSlot[], number>();

/** A number that stays the same for one object and differs between objects; 0 for null. */
function identityOf(value: PollerState["latest"] | AdminSlot[]): number {
  if (value === null) return 0;

  let id = identities.get(value);

  if (id === undefined) {
    id = identityCount += 1;
    identities.set(value, id);
  }

  return id;
}

let identityCount = 0;

/**
 * Everything `liveSnapshot` builds from, as a string that differs whenever the result
 * could. The big inputs are compared by identity: `latest` and `layout` are always
 * replaced, never edited, so a new poll or layout edit gets a new id. The rest is small
 * enough to compare by value: whether the reading is usable (it goes stale with time
 * alone), the token expiry, and per account what `unreadMachines` reads (token present,
 * waiting out a pause, machines listed).
 */
function liveKey(now: number): string {
  const accounts = state.accounts.map((account) => [
    account.id,
    account.token !== null,
    ready(account, now),
    account.machines.map((machine) => machine.deviceId),
  ]);

  return JSON.stringify([
    identityOf(state.latest),
    identityOf(state.layout),
    usableLatest(now) !== null,
    tokenExpiresBy(),
    accounts,
    state.db !== null,
  ]);
}

/**
 * The body of `GET /api/laundry/live`, built once while nothing it shows has changed and
 * reused by every request in between. Its ETag leaves out each machine's `checkedAt`: that
 * is stamped anew on every poll (and on every placeholder), so it would change the tag
 * though nothing a resident sees did. A phone that gets a 304 keeps its old `checkedAt`,
 * which stays consistent with its old `remaining`.
 */
export function liveSnapshot(now = Date.now()): LiveSnapshot {
  const key = liveKey(now);

  if (state.liveMemo?.key === key) return state.liveMemo.snapshot;

  const machines = currentReading(now);

  const body: LiveResponse = {
    live: machines !== null,
    layout: publicLayout(),
    machines: machines ?? [],
    tokenExpiresBy: tokenExpiresBy(),
    pollIntervalMs: POLL_INTERVAL_MS,
  };

  const withoutChecked = { ...body, machines: body.machines.map(({ checkedAt: _checkedAt, ...rest }) => rest) };
  const snapshot = { text: JSON.stringify(body), etag: etagOf(JSON.stringify(withoutChecked)) };

  state.liveMemo = { key, snapshot };

  return snapshot;
}

/** A linked machine with no reading, with the reason in place of a course. */
function placeholderState(
  slot: { kind: MachineKind; id: number },
  status: MachineStatus,
  course: string,
  lastSeen: string | null,
  checkedAt: string,
): LiveMachineState {
  return {
    kind: slot.kind,
    id: slot.id,
    status,
    remaining: null,
    extendedMinutes: 0,
    extendedTotalMinutes: 0,
    total: null,
    progress: null,
    course,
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

/** Why a machine that some account lists has no reading: every such account's token expired, is waiting, or the read failed. */
function unreadReason(deviceId: string, now: number): string {
  const listing = state.accounts.filter((account) => lists(account, deviceId));

  if (listing.every((account) => account.token === null)) return "SmartThings 토큰이 만료됐어요";

  if (listing.every((account) => !ready(account, now))) return "SmartThings 요청이 많아 잠시 기다리는 중이에요";

  return "최신 정보를 확인하지 못했어요";
}

/**
 * Linked machines missing from the reading. A machine no account lists any more
 * (say, someone registered it to their own account) is disconnected; one whose
 * accounts can't read it right now is unavailable, with the reason.
 */
function unreadMachines(states: readonly LiveMachineState[], now: number): LiveMachineState[] {
  const read = new Set(states.map(machineKey));
  const missing = state.layout.filter((slot) => slot.deviceId !== null && !read.has(machineKey(slot)));

  if (missing.length === 0) return [];

  const checkedAt = new Date(now).toISOString();
  let lastSeen = new Map<string, string>();

  try {
    if (state.db) lastSeen = new Map(knownMachines(state.db).map((machine) => [machine.deviceId, machine.lastSeen]));
  } catch (error) {
    console.error("[laundry] could not read the known machines:", error);
  }

  return missing.flatMap((slot) => {
    const deviceId = slot.deviceId;

    if (deviceId === null) return [];

    const seen = lastSeen.get(deviceId) ?? null;

    return state.accounts.some((account) => lists(account, deviceId))
      ? [placeholderState(slot, "unavailable", unreadReason(deviceId, now), seen, checkedAt)]
      : [placeholderState(slot, "disconnected", "SmartThings에서 더 이상 읽을 수 없어요", seen, checkedAt)];
  });
}

/** When the token dies for good; never for an OAuth account, which renews its own. */
const expiresBy = (account: Account) =>
  account.tokenSetAt && !account.oauth ? new Date(Date.parse(account.tokenSetAt) + TOKEN_LIFETIME_MS).toISOString() : null;

/** When the first connected token stops working at the latest: 24 hours after Samsung issued it, which was no later than when it was connected. */
export function tokenExpiresBy(): string | null {
  const times = state.accounts.flatMap((account) => {
    const end = account.token ? expiresBy(account) : null;

    return end ? [end] : [];
  });

  const first = times.sort()[0];

  if (first) return first;

  // Only OAuth accounts: they renew themselves well before this, so the dashboard never warns about them.
  const oauthEnds = state.accounts.flatMap((account) =>
    account.token && account.oauth ? [account.oauth.expiresAt + TOKEN_LIFETIME_MS] : [],
  );

  return oauthEnds.length > 0 ? new Date(Math.min(...oauthEnds)).toISOString() : null;
}

/** What the server knows about its own polling, for the admin page. */
export function pollerStatus(now = Date.now()): PollerStatus {
  const { groups } = plan(now);

  const accounts = state.accounts.map((account): AccountStatus => ({
    id: account.id,
    name: account.name,
    state: account.token === null ? "expired" : now < account.pausedUntil ? "paused" : "connected",
    tokenSetAt: account.tokenSetAt,
    tokenExpiresBy: account.token ? expiresBy(account) : null,
    foundCount: account.machines.length,
    machineCount: groups.find((group) => group.account === account)?.devices.length ?? 0,
    oauth: account.oauth !== null,
    events: account.oauth !== null && account.subscribedTo !== null && state.webhookSeenAt !== null,
  }));

  return {
    polling: hasToken(),
    live: currentReading(now) !== null,
    logging: state.db !== null,
    machineCount: groups.reduce((sum, group) => sum + group.devices.length, 0),
    accounts,
    oauthAvailable: oauthConfig() !== null,
    webhookSeenAt: state.webhookSeenAt === null ? null : new Date(state.webhookSeenAt).toISOString(),
  };
}

/** The machine list as anyone sees it. */
export const publicLayout = (): LayoutSlot[] => state.layout.map(publicSlot);

/** The machine list with each slot's SmartThings device, for the admin page. */
export const adminLayout = (): AdminSlot[] => [...state.layout];

/**
 * Lists an account's machines again when some have no SmartThings name, which
 * happens for a token connected before names were kept. Once per token, so a
 * machine that really has no name doesn't cost a request on every admin visit.
 */
export async function fetchMissingNames() {
  await Promise.all(
    state.accounts.map(async (account) => {
      const token = account.token;

      if (!token || account.namesFetchedFor === token) return;

      if (account.machines.length > 0 && account.machines.every((machine) => machine.label !== null)) return;

      account.namesFetchedFor = token;

      try {
        const found = await listMachines(token);

        if (found.length === 0 || account.token !== token) return;

        account.machines = found;
        saveAccountSafely(account);
      } catch (error) {
        console.error("[laundry] could not fetch the SmartThings machine names:", error);
      }
    }),
  );
}

/** Why a machine couldn't be renamed in SmartThings. */
export class RelabelError extends Error {
  constructor(readonly code: "NOT_LISTED" | "NO_WRITE_SCOPE") {
    super(code);
    this.name = "RelabelError";
  }
}

/**
 * Renames a machine in the SmartThings app (`PUT /devices/{id}`), with the first
 * account that lists it and is allowed to: OAuth accounts first, then tokens.
 * An account whose token lacks the `w:devices` scope gets a 403 and the next one
 * is tried. On success every account's copy of the name is updated.
 * Throws a RelabelError when no connected account lists the machine or none may
 * rename it, or the UpstreamError of the last account that failed otherwise.
 */
export async function relabelMachine(deviceId: string, label: string, now = Date.now()) {
  const candidates = state.accounts
    .filter((account) => account.token !== null && lists(account, deviceId))
    .toSorted((a, b) => Number(b.oauth !== null) - Number(a.oauth !== null));

  if (candidates.length === 0) throw new RelabelError("NOT_LISTED");

  let failure: UpstreamError | null = null;

  for (const account of candidates) {
    try {
      await refreshIfDue(account, now);

      const token = account.token;

      if (!token) continue;

      await relabelDevice(token, deviceId, label);
    } catch (error) {
      const upstream = error instanceof UpstreamError ? error : new UpstreamError(503);

      // 403: this token may read but not rename; another account might be allowed to.
      if (upstream.status !== 403) failure = upstream;

      continue;
    }

    for (const other of state.accounts) {
      if (!lists(other, deviceId)) continue;

      other.machines = other.machines.map((machine) => (machine.deviceId === deviceId ? { ...machine, label } : machine));
      saveAccountSafely(other);
    }

    return;
  }

  throw failure ?? new RelabelError("NO_WRITE_SCOPE");
}

/** Every washer and dryer any account found, each once, with the names of the accounts that list it. */
export function smartThingsMachines(): ListedMachine[] {
  const byDevice = new Map<string, ListedMachine>();

  for (const account of state.accounts)
    for (const machine of account.machines) {
      const listed = byDevice.get(machine.deviceId);

      if (listed) listed.accounts.push(account.name);
      else byDevice.set(machine.deviceId, { ...machine, accounts: [account.name] });
    }

  return [...byDevice.values()];
}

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

  if (db && state.accounts.length === 0)
    state.accounts = await loadAccounts(db).catch((error) => {
      console.error("[laundry] could not load the stored accounts:", error);

      return [];
    });

  logSafely((log) => {
    const seen = Date.parse(readMeta(log, "webhook_seen_at") ?? "");

    if (!Number.isNaN(seen)) state.webhookSeenAt = seen;
  });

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
    accounts: [],
    layout: unlinkedLayout(),
    timer: null,
    latest: null,
    busy: false,
    extensions: new Map(),
    pushSender: null,
    prunedAt: 0,
    liveMemo: null,
    webhookSeenAt: null,
    liveWatch: new LiveWatch(),
    expiryWarned: new Map(),
    refreshFailing: new Map(),
    readFailures: new Map(),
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

// --- Webhook events -----------------------------------------------------------

/** Remembers that the webhook works, so OAuth accounts slow their rereads down. */
function noteWebhook(now: number) {
  const first = state.webhookSeenAt === null;

  state.webhookSeenAt = now;

  // Written at most once a minute: events can come in bursts.
  if (first || now - Date.parse(readMetaSafely("webhook_seen_at") ?? "") > 60_000)
    logSafely((db) => writeMeta(db, "webhook_seen_at", new Date(now).toISOString()));
}

function readMetaSafely(key: string): string | null {
  try {
    return state.db ? readMeta(state.db, key) : null;
  } catch {
    return null;
  }
}

/**
 * Applies pushed changes to the OAuth accounts' snapshots and reads the machines
 * again from them, without asking Samsung. An event for a device no snapshot
 * holds yet is dropped: the next reread brings it. `removed` lists apps someone
 * disconnected in the SmartThings app; their accounts lose their tokens.
 */
export function applyWebhookEvents(
  installedAppId: string | null,
  events: readonly WebhookEvent[],
  removed: readonly string[] = [],
  now = Date.now(),
) {
  noteWebhook(now);

  for (const id of removed) {
    const account = state.accounts.find((candidate) => candidate.oauth?.installedAppId === id);

    if (account) forgetToken(account, "token_expired", "removed");
  }

  const accounts = state.accounts.filter(
    (account) => account.oauth && (installedAppId === null || account.oauth.installedAppId === installedAppId),
  );

  let changed = false;

  for (const event of events) {
    for (const account of accounts) {
      const snapshot = account.snapshots.get(event.deviceId);

      if (!snapshot) continue;

      changed = true;

      if (event.kind === "health") {
        snapshot.health = event.state;
        continue;
      }

      const component = (snapshot.raw.components[event.componentId] ??= {});
      const capability = (component[event.capability] ??= {});

      capability[event.attribute] = { value: event.value, ...(event.unit !== undefined && { unit: event.unit }), timestamp: event.at };
    }
  }

  if (changed) void pollOnce(now);
}
