/**
 * The /api/laundry contract. Routes build these shapes; the browser client
 * parses every response with them, so both sides agree on one definition.
 */
import { z } from "zod";

export const MACHINE_KINDS = ["washer", "dryer"] as const;
export const MachineKindSchema = z.enum(MACHINE_KINDS);

/**
 * "unknown": never connected. "disconnected": the usage log has read it before,
 * but the current SmartThings token no longer lists it (say, someone registered
 * it to their own account).
 */
export const MACHINE_STATUSES = ["running", "ready", "paused", "unavailable", "unknown", "error", "offline", "disconnected"] as const;
export const MachineStatusSchema = z.enum(MACHINE_STATUSES);

export const DoorStateSchema = z.enum(["open", "closed"]);

export const API_ERROR_CODES = [
  "BAD_TOKEN",
  "CONTENT_TYPE",
  "ORIGIN_REJECTED",
  "LOCAL_ONLY",
  "SERVER_SETUP",
  "NOT_ADMIN",
  "BAD_LOGIN",
  "TOKEN_EXPIRED",
  "PERMISSION",
  "DEVICE_NOT_FOUND",
  "PLAN_REQUIRED",
  "RATE_LIMIT",
  "UPSTREAM_UNAVAILABLE",
  "PUSH_UNAVAILABLE",
  "PUSH_BAD_SUBSCRIPTION",
  "PUSH_NOT_RUNNING",
  // Client-side only
  "NETWORK",
  "BAD_RESPONSE",
] as const;

export const ApiErrorSchema = z.object({
  code: z.enum(API_ERROR_CODES),
  message: z.string(),
  /** Seconds to wait before retrying. */
  retryAfter: z.number().optional(),
});

/** One machine's state, as returned by `/status` and `/connect`. */
export const LiveMachineStateSchema = z.object({
  kind: MachineKindSchema,
  /** Machine number shown on the dashboard. */
  id: z.number(),
  status: MachineStatusSchema,
  /** Minutes left, as reported by the device. Only set while running. */
  remaining: z.number().nullable(),
  /** Minutes the current cycle's remaining time last jumped up by, e.g. after weight sensing or an added rinse. Only the latest jump, not the total. */
  extendedMinutes: z.number(),
  /** Minutes the current cycle's remaining time has jumped up by in total, across all jumps. */
  extendedTotalMinutes: z.number(),
  /** Total cycle length in minutes. */
  total: z.number().nullable(),
  /** 0–100. */
  progress: z.number().nullable(),
  course: z.string(),
  online: z.boolean(),
  healthKnown: z.boolean(),
  /** When this service last asked Samsung. */
  checkedAt: z.string(),
  /** When Samsung last recorded the device attribute. */
  updatedAt: z.string().nullable(),
  completionTime: z.string().nullable(),
  /** From `samsungce.doorState`; null when the machine does not report it or is offline. */
  door: DoorStateSchema.nullable(),
  /** True when the door has stayed closed since the machine stopped; null when unknown. */
  unopenedSinceStop: z.boolean().nullable(),
  live: z.literal(true),
});

/** `GET /api/laundry/live`: the server poller's latest reading, for anyone. */
export const LiveResponseSchema = z.object({
  /** True while the poller has a reading from the last two poll intervals. */
  live: z.boolean(),
  /** Every polled machine, or empty when not live. */
  machines: z.array(LiveMachineStateSchema),
  /** Latest time the server's token can still work (it may expire sooner), or null without a token. */
  tokenExpiresBy: z.string().nullable(),
  pollIntervalMs: z.number(),
});

export const LoginRequestSchema = z.object({
  user: z.string().max(200),
  password: z.string().max(200),
});

export const AdminSessionResponseSchema = z.object({
  admin: z.boolean(),
});

/** `POST /api/admin/token`: a SmartThings personal access token for the poller. */
export const TokenRequestSchema = z.object({
  token: z.string(),
});

// --- Usage log ------------------------------------------------------------

export const CYCLE_EVENT_KINDS = ["start", "pause", "resume", "extend", "phase", "finish", "stop", "end", "offline", "online"] as const;

export const CycleEventSchema = z.object({
  at: z.string(),
  kind: z.enum(CYCLE_EVENT_KINDS),
  /** Job phase for "phase" events, e.g. "rinse". */
  phase: z.string().nullable(),
  /** Minutes added for "extend"; minutes left for "stop". */
  minutes: z.number().nullable(),
});

export const CYCLE_OUTCOMES = ["running", "paused", "completed", "stopped"] as const;

export const CycleSchema = z.object({
  kind: MachineKindSchema,
  /** Machine number shown on the dashboard. */
  id: z.number(),
  startedAt: z.string(),
  /** True when the machine was already running when logging began, so the real start may be earlier. */
  startedBeforeLog: z.boolean(),
  /** When the machine went back to ready; null while it is still in the cycle. */
  endedAt: z.string().nullable(),
  /** When it reported the cycle finished, which can be before `endedAt`. */
  finishedAt: z.string().nullable(),
  outcome: z.enum(CYCLE_OUTCOMES),
  /** Samsung's course code, e.g. "69". There is no name table for these yet. */
  course: z.string().nullable(),
  /** Total minutes the remaining time jumped up during the cycle. */
  extendedMinutes: z.number(),
  /** Progress (%) at the last reading of the cycle. */
  progress: z.number().nullable(),
  events: z.array(CycleEventSchema),
});

export const OUTAGE_REASONS = ["no_token", "token_expired", "plan_required", "rate_limited", "upstream_error", "server_stopped"] as const;

export const OutageSchema = z.object({
  startedAt: z.string(),
  /** Null while the outage is still going on. */
  endedAt: z.string().nullable(),
  reason: z.enum(OUTAGE_REASONS),
});

export const PollerStatusSchema = z.object({
  /** The poller has a token. */
  polling: z.boolean(),
  live: z.boolean(),
  /** The usage log database is open. */
  logging: z.boolean(),
  tokenSetAt: z.string().nullable(),
  tokenExpiresBy: z.string().nullable(),
  /** Number of machines the poller reads. */
  machineCount: z.number(),
});

/** `GET /api/laundry/history?kind=&id=`: one machine's most recent uses, newest first, for its detail pop-up. */
export const MachineHistoryResponseSchema = z.object({
  cycles: z.array(CycleSchema),
});

/** `GET /api/admin/log`. Newest first. */
export const AdminLogResponseSchema = z.object({
  poller: PollerStatusSchema,
  cycles: z.array(CycleSchema),
  outages: z.array(OutageSchema),
  /** The log covers cycles that started at or after this time, plus any still running. */
  since: z.string(),
});

// --- Push notifications -------------------------------------------------------

/** A browser's `PushSubscription.toJSON()`, as much of it as the server needs. */
export const PushSubscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});

export const PushMachineSchema = z.object({
  kind: MachineKindSchema,
  id: z.number().int().min(1).max(99),
});

/**
 * `POST /api/laundry/push`: "subscribe" asks for one notification when that machine
 * next finishes, "cancel" takes it back, "list" only reads. Every action answers
 * with the machines this browser is waiting on.
 */
export const PushRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("subscribe"), subscription: PushSubscriptionSchema, machine: PushMachineSchema }),
  z.object({ action: z.literal("cancel"), endpoint: PushSubscriptionSchema.shape.endpoint, machine: PushMachineSchema }),
  z.object({ action: z.literal("list"), endpoint: PushSubscriptionSchema.shape.endpoint }),
]);

export const PushStateResponseSchema = z.object({
  /** Machines this browser gets a notification for when they finish. */
  waiting: z.array(PushMachineSchema),
});

/** `GET /api/laundry/push`: the server's VAPID public key, or null when push isn't set up. */
export const PushConfigResponseSchema = z.object({
  publicKey: z.string().nullable(),
});
