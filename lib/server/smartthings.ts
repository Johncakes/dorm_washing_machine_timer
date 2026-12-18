import "server-only";
import { z } from "zod";
import type { LiveMachineState, MachineKind, MachineStatus, SmartThingsMachine } from "@/lib/laundry/types";
import { MACHINES_PER_KIND } from "@/lib/laundry/machines";
import { DEVICE_ID_PATTERN, type DeviceEntry } from "./devices";
import { DEMO_TOKEN, fakeDevicesResponse, relabelFakeMachine } from "./fake-smartthings";
import { cachedHealth } from "./health-cache";

const API_BASE = "https://api.smartthings.com/v1/devices";

/** The pretend-machines token, accepted only outside production builds. */
export const isDemoToken = (token: string) => process.env.NODE_ENV !== "production" && token === DEMO_TOKEN;

const TIMEOUT_MS = 8_000;

/** A failed SmartThings request, carrying the HTTP status to map to a user-facing error. */
export class UpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter = 30,
  ) {
    super(`SmartThings request failed (${status})`);
    this.name = "UpstreamError";
  }
}

// --- Response schemas -------------------------------------------------------
// Lenient on purpose: a missing or malformed attribute becomes null/undefined
// instead of failing the whole reading, and is then shown as unknown, never guessed.

const MODERN_STATES = ["running", "paused", "ready"] as const;
const LEGACY_STATES = ["run", "pause", "stop", "idle"] as const;

const JOB_PHASES = [
  "drumCleaning",
  "wash",
  "washing",
  "aIWash",
  "rinse",
  "rinsing",
  "aIRinse",
  "spin",
  "spinning",
  "finish",
  "finished",
  "drying",
  "aIDrying",
  "cooling",
  "wrinklePrevent",
  "weightSensing",
  "soilLevelSensing",
  "none",
] as const;

/** One capability attribute `{ value, timestamp }` whose value must match `value`. */
const attribute = <V extends z.ZodType>(value: V) =>
  z
    .object({
      value: value.nullish().catch(null),
      timestamp: z.string().optional().catch(undefined),
    })
    .optional()
    .catch(undefined);

// Washers and dryers report the same fields; only the capability and job-phase names differ.
const ModernBaseSchema = z.object({
  operatingState: attribute(z.enum(MODERN_STATES)),
  remainingTime: attribute(z.number()),
  operationTime: attribute(z.number()),
  progress: attribute(z.number()),
});

const LegacyBaseSchema = z.object({
  machineState: attribute(z.enum(LEGACY_STATES)),
  completionTime: attribute(z.string()),
});

const lenient = <S extends z.ZodObject>(schema: S) => schema.optional().catch(undefined);

const ModernWasherSchema = lenient(
  ModernBaseSchema.extend({ washerJobPhase: attribute(z.enum(JOB_PHASES)), washerJobState: attribute(z.enum(JOB_PHASES)) }),
);

const LegacyWasherSchema = lenient(LegacyBaseSchema.extend({ washerJobState: attribute(z.enum(JOB_PHASES)) }));

const ModernDryerSchema = lenient(
  ModernBaseSchema.extend({ dryerJobPhase: attribute(z.enum(JOB_PHASES)), dryerJobState: attribute(z.enum(JOB_PHASES)) }),
);

const LegacyDryerSchema = lenient(LegacyBaseSchema.extend({ dryerJobState: attribute(z.enum(JOB_PHASES)) }));

/** Current power draw in watts, from the energy meter both kinds report. */
const PowerReportSchema = lenient(z.object({ powerConsumption: attribute(z.object({ power: z.number().optional().catch(undefined) })) }));

const DOOR_STATES = ["open", "closed"] as const;

/** `samsungce.doorState`: reported by washers and dryers that have a door sensor. */
const DoorCapabilitySchema = z
  .object({ doorState: attribute(z.enum(DOOR_STATES)) })
  .optional()
  .catch(undefined);

/** `GET /devices/{id}/status`. Anything unexpected parses to an empty reading. */
export const DeviceStatusSchema = z
  .object({
    components: z
      .object({
        main: z
          .object({
            "samsungce.washerOperatingState": ModernWasherSchema,
            washerOperatingState: LegacyWasherSchema,
            "samsungce.dryerOperatingState": ModernDryerSchema,
            dryerOperatingState: LegacyDryerSchema,
            powerConsumptionReport: PowerReportSchema,
            "samsungce.doorState": DoorCapabilitySchema,
          })
          .optional()
          .catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .catch({});

/** One attribute exactly as Samsung sent it, for the change log. */
const RawAttributeSchema = z.object({
  value: z.json().optional().catch(null),
  unit: z.string().optional().catch(undefined),
  timestamp: z.string().optional().catch(undefined),
});

/**
 * `GET /devices/{id}/status` kept whole: component → capability → attribute.
 * A malformed part becomes empty instead of failing the reading.
 */
export const RawStatusSchema = z
  .object({
    components: z
      .record(z.string(), z.record(z.string(), z.record(z.string(), RawAttributeSchema.nullable().catch(null)).catch({})).catch({}))
      .catch({}),
  })
  .catch({ components: {} });

export type RawStatus = z.infer<typeof RawStatusSchema>;

/** `GET /devices/{id}/health`. */
export const DeviceHealthSchema = z.object({ state: z.string().optional().catch(undefined) }).catch({});

export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;

export type DeviceHealth = z.infer<typeof DeviceHealthSchema>;

type JobPhase = (typeof JOB_PHASES)[number];

/** The kind-independent part of one reading. */
interface Capabilities {
  modern: z.infer<typeof ModernBaseSchema> | undefined;
  legacy: z.infer<typeof LegacyBaseSchema> | undefined;
  phase: JobPhase | null | undefined;
}

function capabilitiesFor(kind: MachineKind, device: DeviceStatus): Capabilities {
  const main = device.components?.main;

  if (kind === "washer") {
    const modern = main?.["samsungce.washerOperatingState"];
    const legacy = main?.washerOperatingState;

    return { modern, legacy, phase: modern?.washerJobPhase?.value ?? modern?.washerJobState?.value ?? legacy?.washerJobState?.value };
  }

  const modern = main?.["samsungce.dryerOperatingState"];
  const legacy = main?.dryerOperatingState;

  return { modern, legacy, phase: modern?.dryerJobPhase?.value ?? modern?.dryerJobState?.value ?? legacy?.dryerJobState?.value };
}

// --- Mapping ----------------------------------------------------------------

const FROM_MODERN = {
  running: "running",
  paused: "paused",
  ready: "ready",
} as const satisfies Record<(typeof MODERN_STATES)[number], MachineStatus>;

const FROM_LEGACY = {
  run: "running",
  pause: "paused",
  stop: "ready",
  idle: "ready",
} as const satisfies Record<(typeof LEGACY_STATES)[number], MachineStatus>;

const COURSE_NAMES = {
  drumCleaning: "무세제 통세척",
  wash: "세탁",
  washing: "세탁",
  aIWash: "AI 세탁",
  rinse: "헹굼",
  rinsing: "헹굼",
  aIRinse: "AI 헹굼",
  spin: "탈수",
  spinning: "탈수",
  finish: "완료",
  finished: "완료",
  drying: "건조",
  aIDrying: "AI 건조",
  cooling: "냉각",
  wrinklePrevent: "구김 방지",
  weightSensing: "무게 감지",
  soilLevelSensing: "오염도 감지",
  none: "대기",
} as const satisfies Record<(typeof JOB_PHASES)[number], string>;

function fallbackCourse(kind: MachineKind, status: MachineStatus): string {
  switch (status) {
    case "running":
      return kind === "washer" ? "세탁 중" : "건조 중";
    case "paused":
      return "일시정지";
    case "ready":
      return "작동하지 않음";
    default:
      return "상태 확인 필요";
  }
}

/** Milliseconds since epoch, or null when the timestamp is missing or not a date. */
function timeOf(value: string | undefined): number | null {
  const ms = Date.parse(value ?? "");

  return Number.isNaN(ms) ? null : ms;
}

/** The latest of several timestamps, or undefined when any is missing or not a date. */
function lastStamp(stamps: (string | undefined)[]): string | undefined {
  let latest = -Infinity;

  for (const stamp of stamps) {
    const ms = timeOf(stamp);

    if (ms == null) return undefined;

    latest = Math.max(latest, ms);
  }

  return new Date(latest).toISOString();
}

/**
 * True when the door is closed and its last change came before the machine
 * stopped, i.e. nobody has opened it since the cycle ended. Null when the
 * machine is not stopped or either timestamp is missing.
 */
function unopenedSinceStop(
  status: MachineStatus,
  door: (typeof DOOR_STATES)[number] | null,
  doorChangedAt: string | undefined,
  stoppedAt: string | undefined,
): boolean | null {
  if (status !== "ready" || door == null) return null;

  if (door === "open") return false;

  const doorMs = timeOf(doorChangedAt);
  const stopMs = timeOf(stoppedAt);

  if (doorMs == null || stopMs == null) return null;

  return doorMs <= stopMs;
}

/**
 * Backoff in seconds from Retry-After or SmartThings' X-RateLimit-Reset, clamped to 10–300.
 * SmartThings documents X-RateLimit-Reset as seconds until the window ends.
 */
function retrySeconds(response: Response): number {
  const retryAfter = Number(response.headers.get("retry-after"));
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  const wait = retryAfter > 0 ? retryAfter : reset > 0 ? Math.ceil(reset) : 30;

  return Math.max(10, Math.min(300, wait));
}

/** A finished cycle left untouched this long, drawing no power, counts as done. */
export const STALE_FINISH_MS = 10 * 60_000;

const FINISHED_PHASES: ReadonlySet<JobPhase> = new Set(["finish", "finished"]);

/**
 * Some machines finish a cycle but never switch their operating state back from
 * "running" (seen on a dryer on 2026-11-28; the SmartThings app said the cycle was
 * complete). True when the phase says finished or progress is 100, none of the
 * cycle fields has changed for STALE_FINISH_MS, and the meter shows no power draw.
 */
function finishedButStuck({ modern, phase }: Capabilities, power: number | undefined, checkedAt: string): boolean {
  const progress = modern?.progress?.value;

  if (!(phase && FINISHED_PHASES.has(phase)) && !(progress != null && progress >= 100)) return false;

  if (power !== undefined && power > 0) return false;

  const stamps = [modern?.operatingState?.timestamp, modern?.remainingTime?.timestamp, modern?.progress?.timestamp].map((stamp) =>
    Date.parse(stamp ?? ""),
  );

  // Without every timestamp there is no way to tell a stuck state from a fresh one.
  if (stamps.some(Number.isNaN)) return false;

  return Date.parse(checkedAt) - Math.max(...stamps) >= STALE_FINISH_MS;
}

/**
 * Converts a parsed SmartThings washer or dryer status into the dashboard's shape.
 * Missing or unreliable values become `null`; they are never guessed.
 */
export function normalizeStatus(
  machine: { kind: MachineKind; id: number },
  device: DeviceStatus,
  health: DeviceHealth | null,
  checkedAt = new Date().toISOString(),
): LiveMachineState {
  const capabilities = capabilitiesFor(machine.kind, device);
  const { modern, legacy, phase } = capabilities;
  const healthState = health?.state;

  const online = healthState !== "OFFLINE";
  const modernState = modern?.operatingState?.value;
  const legacyState = legacy?.machineState?.value;

  const reported: MachineStatus = !online
    ? "offline"
    : modernState
      ? FROM_MODERN[modernState]
      : legacyState
        ? FROM_LEGACY[legacyState]
        : "unavailable";

  const power = device.components?.main?.powerConsumptionReport?.powerConsumption?.value?.power;
  const stuck = reported === "running" && finishedButStuck(capabilities, power, checkedAt);
  const status: MachineStatus = stuck ? "ready" : reported;

  const remainingValue = modern?.remainingTime?.value;
  const remaining = status === "running" && remainingValue != null && remainingValue >= 0 ? Math.round(remainingValue) : null;
  const progress = modern?.progress?.value;
  const duration = modern?.operationTime?.value;
  const doorAttribute = online ? device.components?.main?.["samsungce.doorState"]?.doorState : undefined;
  const door = doorAttribute?.value ?? null;

  // A stuck finish never moved its operating state, so the last cycle-field change marks the stop.
  const stoppedAt = stuck
    ? lastStamp([modern?.operatingState?.timestamp, modern?.remainingTime?.timestamp, modern?.progress?.timestamp])
    : (modern?.operatingState?.timestamp ?? legacy?.machineState?.timestamp);

  return {
    kind: machine.kind,
    id: machine.id,
    status,
    remaining,
    total: duration != null && duration > 0 ? duration : null,
    progress: progress == null ? null : Math.min(100, Math.max(0, progress)),
    course: stuck ? COURSE_NAMES.finished : phase ? COURSE_NAMES[phase] : fallbackCourse(machine.kind, status),
    online,
    healthKnown: healthState !== undefined,
    checkedAt,
    updatedAt: modern?.remainingTime?.timestamp ?? modern?.operatingState?.timestamp ?? legacy?.machineState?.timestamp ?? null,
    completionTime: legacy?.completionTime?.value ?? null,
    extendedMinutes: 0,
    extendedTotalMinutes: 0,
    door,
    unopenedSinceStop: unopenedSinceStop(status, door, doorAttribute?.timestamp, stoppedAt),
    live: true,
  };
}

// --- HTTP -------------------------------------------------------------------

/** GETs a SmartThings API URL and parses it with `schema`. Unparseable bodies are a 502. */
async function samsungFetch<S extends z.ZodType>(url: string, token: string, schema: S): Promise<z.infer<S>> {
  // Only ever send the token to the devices API.
  if (url !== API_BASE && !url.startsWith(`${API_BASE}/`) && !url.startsWith(`${API_BASE}?`)) throw new UpstreamError(502);

  if (isDemoToken(token)) {
    const fake = fakeDevicesResponse(url.slice(API_BASE.length));

    if (fake === null) throw new UpstreamError(404);

    return schema.parse(fake);
  }

  let response: Response;

  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Never forward a device credential to a redirect destination.
      redirect: "manual",
      cache: "no-store",
    });
  } catch {
    throw new UpstreamError(503);
  }

  if (response.status >= 300 && response.status < 400) throw new UpstreamError(502);

  if (!response.ok) throw new UpstreamError(response.status, retrySeconds(response));

  const json = await response.json().catch(() => {
    throw new UpstreamError(502);
  });

  const parsed = schema.safeParse(json);

  if (!parsed.success) throw new UpstreamError(502);

  return parsed.data;
}

/** GETs one device endpoint. */
function samsungGet<S extends z.ZodType>(deviceId: string, path: "/status" | "/health", token: string, schema: S): Promise<z.infer<S>> {
  // Never let a malformed device ID change the request path.
  if (!DEVICE_ID_PATTERN.test(deviceId)) return Promise.reject(new UpstreamError(404));

  return samsungFetch(`${API_BASE}/${deviceId}${path}`, token, schema);
}

/**
 * `PUT /devices/{id}`: changes the name the machine has in the SmartThings app.
 * Needs a token with the `w:devices` scope; without it Samsung answers 403.
 */
export async function relabelDevice(token: string, deviceId: string, label: string): Promise<void> {
  // Never let a malformed device ID change the request path.
  if (!DEVICE_ID_PATTERN.test(deviceId)) throw new UpstreamError(404);

  if (isDemoToken(token)) {
    if (!relabelFakeMachine(deviceId, label)) throw new UpstreamError(404);

    return;
  }

  let response: Response;

  try {
    response = await fetch(`${API_BASE}/${deviceId}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ label }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Never forward a device credential to a redirect destination.
      redirect: "manual",
      cache: "no-store",
    });
  } catch {
    throw new UpstreamError(503);
  }

  if (response.status >= 300 && response.status < 400) throw new UpstreamError(502);

  if (!response.ok) throw new UpstreamError(response.status, retrySeconds(response));
}

// --- Discovery --------------------------------------------------------------

/** `GET /devices`. Only the fields used to recognise and number machines; bad items are skipped. */
const DeviceListSchema = z.object({
  items: z
    .array(
      z
        .object({
          deviceId: z.string(),
          /** The name the owner gave the device in the SmartThings app, e.g. "Dryer 3". */
          label: z.string().nullish().catch(null),
          components: z.array(z.object({ id: z.string(), capabilities: z.array(z.object({ id: z.string() })).catch([]) })).catch([]),
        })
        .nullable()
        .catch(null),
    )
    .catch([]),
  _links: z
    .object({ next: z.object({ href: z.string() }).nullish().catch(null) })
    .nullish()
    .catch(null),
});

type DeviceList = z.infer<typeof DeviceListSchema>;

type DeviceListItem = NonNullable<DeviceList["items"][number]>;

const WASHER_CAPABILITIES = new Set(["samsungce.washerOperatingState", "washerOperatingState"]);
const DRYER_CAPABILITIES = new Set(["samsungce.dryerOperatingState", "dryerOperatingState"]);

/** Washer or dryer by the main component's capabilities, never by the user-editable name. */
function kindOf(item: DeviceListItem): MachineKind | null {
  const capabilities = item.components.find((c) => c.id === "main")?.capabilities.map((c) => c.id) ?? [];

  if (capabilities.some((id) => WASHER_CAPABILITIES.has(id))) return "washer";

  if (capabilities.some((id) => DRYER_CAPABILITIES.has(id))) return "dryer";

  return null;
}

/** Large accounts are paged; a dorm has far fewer devices than this many pages. */
const MAX_LIST_PAGES = 5;

/** The machine number in a label: its last whole number, if it is 1–5. "Dryer 3" → 3, "세탁기 2번" → 2. */
export function labelNumber(label: string | null | undefined): number | null {
  const n = Number((label ?? "").match(/\d+/g)?.at(-1));

  return Number.isInteger(n) && n >= 1 && n <= MACHINES_PER_KIND ? n : null;
}

/** Every washer and dryer the token can see, with its SmartThings name, in the order Samsung returns them. */
export async function listMachines(token: string): Promise<SmartThingsMachine[]> {
  const items: DeviceListItem[] = [];
  let url: string | null | undefined = API_BASE;

  for (let page = 0; url && page < MAX_LIST_PAGES; page++) {
    const list: DeviceList = await samsungFetch(url, token, DeviceListSchema);

    for (const item of list.items) if (item) items.push(item);

    url = list._links?.next?.href;
  }

  const machines: SmartThingsMachine[] = [];

  for (const item of items) {
    const kind = kindOf(item);

    if (kind && DEVICE_ID_PATTERN.test(item.deviceId)) machines.push({ kind, deviceId: item.deviceId, label: item.label ?? null });
  }

  return machines;
}

/**
 * Numbers washers and dryers by the number in their SmartThings label, so
 * "Dryer 3" is dryer 3. A machine whose label has no number from 1 to 5, or whose
 * number is already taken, gets the lowest free number of its kind, in list
 * order. Machines beyond five of a kind are left out. Only used to link a first
 * token's machines before an admin has linked any by hand.
 */
export function numberMachines(found: readonly SmartThingsMachine[]): DeviceEntry[] {
  const machines: DeviceEntry[] = [];
  const unnumbered: SmartThingsMachine[] = [];
  const taken = { washer: new Set<number>(), dryer: new Set<number>() };

  for (const machine of found) {
    const id = labelNumber(machine.label);

    if (id !== null && !taken[machine.kind].has(id)) {
      taken[machine.kind].add(id);
      machines.push({ kind: machine.kind, id, deviceId: machine.deviceId });
    } else {
      unnumbered.push(machine);
    }
  }

  for (const { kind, deviceId } of unnumbered) {
    const id = Array.from({ length: MACHINES_PER_KIND }, (_, i) => i + 1).find((n) => !taken[kind].has(n));

    if (id === undefined) continue;

    taken[kind].add(id);
    machines.push({ kind, id, deviceId });
  }

  const KIND_ORDER = { washer: 0, dryer: 1 };

  return machines.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id - b.id);
}

/** Lists the token's washers and dryers and numbers them; see `numberMachines`. */
export async function discoverMachines(token: string): Promise<DeviceEntry[]> {
  return numberMachines(await listMachines(token));
}

// --- Reading ----------------------------------------------------------------

/** One machine's reading: the dashboard state plus what Samsung actually sent. */
export interface DeviceReading {
  device: DeviceEntry;
  state: LiveMachineState;
  /** Null when the read failed and `state` is an "unavailable" placeholder. */
  raw: RawStatus | null;
  /** Health state ("ONLINE", "OFFLINE"), or null when unknown. */
  health: string | null;
}

/** Reads one machine. Health is optional: if it fails, the device is assumed online. */
async function readDevice(device: DeviceEntry, token: string, checkedAt: string): Promise<DeviceReading> {
  const [raw, health] = await Promise.all([
    samsungGet(device.deviceId, "/status", token, RawStatusSchema),
    cachedHealth(device.deviceId, () => samsungGet(device.deviceId, "/health", token, DeviceHealthSchema).catch(() => null)),
  ]);

  const state = normalizeStatus(device, DeviceStatusSchema.parse(raw), health, checkedAt);

  return { device, state, raw, health: health?.state ?? null };
}

/** Reads one machine, returning its failure instead of throwing so the others still count. */
async function settle(device: DeviceEntry, token: string, checkedAt: string): Promise<DeviceReading | UpstreamError> {
  try {
    return await readDevice(device, token, checkedAt);
  } catch (error) {
    return error instanceof UpstreamError ? error : new UpstreamError(503);
  }
}

/** Placeholder for a configured machine whose read failed while others succeeded. */
function unreadable(device: DeviceEntry, error: UpstreamError, checkedAt: string): LiveMachineState {
  const course =
    error.status === 404
      ? "SmartThings에서 기기를 찾지 못했어요"
      : error.status === 403
        ? "이 기기를 볼 권한이 없어요"
        : "최신 정보를 확인하지 못했어요";

  return {
    kind: device.kind,
    id: device.id,
    status: "unavailable",
    remaining: null,
    total: null,
    progress: null,
    course,
    online: false,
    healthKnown: false,
    checkedAt,
    updatedAt: null,
    completionTime: null,
    extendedMinutes: 0,
    extendedTotalMinutes: 0,
    door: null,
    unopenedSinceStop: null,
    live: true,
  };
}

/** Failures that apply to the whole token rather than one machine, highest priority first. */
const TOKEN_WIDE_STATUSES = [401, 402, 429];

/**
 * Reads every given machine in parallel. A single failing machine comes back as
 * "unavailable". Token-wide failures (expired, plan, rate limit), or every machine
 * failing, throw one UpstreamError for the caller to map.
 */
export async function readMachines(token: string, devices: readonly DeviceEntry[]): Promise<DeviceReading[]> {
  if (devices.length === 0) throw new UpstreamError(404);

  const checkedAt = new Date().toISOString();

  const results = await Promise.all(devices.map((device) => settle(device, token, checkedAt)));

  const errors = results.filter((result) => result instanceof UpstreamError);

  for (const status of TOKEN_WIDE_STATUSES) {
    const tokenError = errors.find((error) => error.status === status);

    if (tokenError) throw tokenError;
  }

  const [firstError] = errors;

  if (firstError && errors.length === results.length) throw firstError;

  return results.map((result, i) =>
    result instanceof UpstreamError
      ? { device: devices[i], state: unreadable(devices[i], result, checkedAt), raw: null, health: null }
      : result,
  );
}

/** Like `readMachines`, but only the dashboard states. */
export async function readMachineStatuses(token: string, devices: readonly DeviceEntry[]): Promise<LiveMachineState[]> {
  return (await readMachines(token, devices)).map((reading) => reading.state);
}

// --- Reading every machine in one call ---------------------------------------

/** `GET /devices?includeStatus=true&includeHealth=true`: each capability carries its status, each device its health. */
const StatusListSchema = z.object({
  items: z
    .array(
      z
        .object({
          deviceId: z.string(),
          healthState: z
            .object({ state: z.string().optional().catch(undefined) })
            .nullish()
            .catch(null),
          components: z
            .array(
              z.object({
                id: z.string(),
                capabilities: z
                  .array(z.object({ id: z.string(), status: z.record(z.string(), z.unknown()).nullish().catch(null) }))
                  .catch([]),
              }),
            )
            .catch([]),
        })
        .nullable()
        .catch(null),
    )
    .catch([]),
  _links: z
    .object({ next: z.object({ href: z.string() }).nullish().catch(null) })
    .nullish()
    .catch(null),
});

/** What Samsung last said about one device: its whole status and its health. */
export interface DeviceSnapshot {
  raw: RawStatus;
  /** "ONLINE", "OFFLINE", or null when unknown. */
  health: string | null;
}

/**
 * Every device's status and health with one request per page (a dorm account has
 * one page), instead of two requests per machine. Used by accounts that get
 * webhook events, to resync now and then.
 */
export async function readAllDevices(token: string): Promise<Map<string, DeviceSnapshot>> {
  const devices = new Map<string, DeviceSnapshot>();
  let url: string | null | undefined = `${API_BASE}?includeStatus=true&includeHealth=true`;

  for (let page = 0; url && page < MAX_LIST_PAGES; page++) {
    const list: z.infer<typeof StatusListSchema> = await samsungFetch(url, token, StatusListSchema);

    for (const item of list.items) {
      if (!item || !DEVICE_ID_PATTERN.test(item.deviceId)) continue;

      const components = Object.fromEntries(
        item.components.map((component) => [component.id, Object.fromEntries(component.capabilities.map((c) => [c.id, c.status ?? {}]))]),
      );

      devices.set(item.deviceId, { raw: RawStatusSchema.parse({ components }), health: item.healthState?.state ?? null });
    }

    url = list._links?.next?.href;
  }

  return devices;
}

/**
 * Builds readings from snapshots already held (from `readAllDevices` and webhook
 * events), without asking Samsung. A machine missing from them comes back as
 * "unavailable"; with none found at all it throws a 404 like `readMachines`.
 */
export function readingsFromSnapshots(
  devices: readonly DeviceEntry[],
  snapshots: ReadonlyMap<string, DeviceSnapshot>,
  checkedAt = new Date().toISOString(),
): DeviceReading[] {
  if (!devices.some((device) => snapshots.has(device.deviceId))) throw new UpstreamError(404);

  return devices.map((device) => {
    const snapshot = snapshots.get(device.deviceId);

    if (!snapshot) return { device, state: unreadable(device, new UpstreamError(404), checkedAt), raw: null, health: null };

    const state = normalizeStatus(
      device,
      DeviceStatusSchema.parse(snapshot.raw),
      snapshot.health ? { state: snapshot.health } : null,
      checkedAt,
    );

    return { device, state, raw: snapshot.raw, health: snapshot.health };
  });
}
