/**
 * The /api/laundry contract. Routes build these shapes; the browser client
 * parses every response with them, so both sides agree on one definition.
 */
import { z } from "zod";
import { AREA_NAMES, MAX_NAME_LENGTH, MAX_SLOT_ID } from "./machines";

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
  "BAD_DEVICES",
  "BAD_ACCOUNT",
  "NO_ACCOUNT",
  "TOO_MANY_ACCOUNTS",
  "BAD_LABEL",
  "NOT_LISTED",
  "NO_WRITE_PERMISSION",
  "BAD_REPORT",
  "LOG_UNAVAILABLE",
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

export const AreaNameSchema = z.enum(AREA_NAMES);

export const SlotIdSchema = z.number().int().min(1).max(MAX_SLOT_ID);

export const SlotNameSchema = z.string().trim().min(1).max(MAX_NAME_LENGTH);

/**
 * One machine on the dashboard, as an admin set it up. `id` is unique per kind
 * across every area and never changes, so history and notifications follow it
 * through renames; `name` is what the card shows.
 */
export const LayoutSlotSchema = z.object({
  id: SlotIdSchema,
  area: AreaNameSchema,
  kind: MachineKindSchema,
  name: SlotNameSchema,
  /** Under maintenance: shown greyed out with a wrench, and can't be waited on. */
  maintenance: z.boolean(),
});

/** `GET /api/laundry/live`: the server poller's latest reading, for anyone. */
export const LiveResponseSchema = z.object({
  /** True while the poller has a reading from the last two poll intervals. */
  live: z.boolean(),
  /** Every machine on the dashboard, in order, whether or not it is connected. */
  layout: z.array(LayoutSlotSchema),
  /** Every polled machine, or empty when not live. */
  machines: z.array(LiveMachineStateSchema),
  /** Latest time the soonest-expiring connected token can still work (it may expire sooner), or null without a token. */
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

/** How many SmartThings accounts the server can read with at once. */
export const MAX_ACCOUNTS = 5;

/** How long an account's name may be. */
export const MAX_ACCOUNT_NAME_LENGTH = 20;

export const AccountIdSchema = z.number().int().min(1);

export const AccountNameSchema = z.string().trim().min(1).max(MAX_ACCOUNT_NAME_LENGTH);

/** `PATCH /api/admin/token`: renames an account. */
export const AccountRenameSchema = z.object({
  accountId: AccountIdSchema,
  name: AccountNameSchema,
});

/** `DELETE /api/admin/token`: removes an account and forgets its token. */
export const AccountRemoveSchema = z.object({
  accountId: AccountIdSchema,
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

/** One SmartThings account the server reads with, for the admin page. */
export const AccountStatusSchema = z.object({
  id: AccountIdSchema,
  name: z.string(),
  /** "connected": its token works. "expired": it has no working token. "paused": Samsung asked it to wait (rate limit or plan). */
  state: z.enum(["connected", "expired", "paused"]),
  tokenSetAt: z.string().nullable(),
  tokenExpiresBy: z.string().nullable(),
  /** Washers and dryers the token found when it was connected. */
  foundCount: z.number(),
  /** Dashboard machines this account reads right now. */
  machineCount: z.number(),
  /** Connected by signing in to Samsung: the token renews itself. */
  oauth: z.boolean(),
  /** Its machines' changes arrive by webhook, so it rereads them only every few minutes. */
  events: z.boolean(),
});

export const PollerStatusSchema = z.object({
  /** At least one account has a token. */
  polling: z.boolean(),
  live: z.boolean(),
  /** The usage log database is open. */
  logging: z.boolean(),
  /** Number of machines the poller reads, across all accounts. */
  machineCount: z.number(),
  accounts: z.array(AccountStatusSchema),
  /** The server has a SmartThings app's credentials, so an account can be connected by signing in to Samsung. */
  oauthAvailable: z.boolean(),
  /** When a webhook event or confirmation last arrived. */
  webhookSeenAt: z.string().nullable(),
});

/** `GET /api/laundry/history?kind=&id=`: one machine's most recent uses, newest first, for its detail pop-up. */
export const MachineHistoryResponseSchema = z.object({
  cycles: z.array(CycleSchema),
});

// --- Admin device list ---------------------------------------------------------

/** A slot with the SmartThings machine it reads, if any. Admin only. */
export const AdminSlotSchema = LayoutSlotSchema.extend({
  deviceId: z.string().max(64).nullable(),
});

/** A washer or dryer the current SmartThings token can read. */
export const SmartThingsMachineSchema = z.object({
  kind: MachineKindSchema,
  deviceId: z.string(),
  /** The name it has in the SmartThings app. */
  label: z.string().nullable(),
});

/** A machine any account found, with the names of the accounts that list it. */
export const ListedMachineSchema = SmartThingsMachineSchema.extend({
  accounts: z.array(z.string()),
});

/** `GET` and `PUT /api/admin/devices`. */
export const AdminDevicesResponseSchema = z.object({
  slots: z.array(AdminSlotSchema),
  /** Machines the accounts found when they were connected, each once. */
  smartThings: z.array(ListedMachineSchema),
});

/** `PUT /api/admin/devices`: the whole list, in order. A slot without an id is new. */
export const AdminDevicesRequestSchema = z.object({
  slots: z.array(AdminSlotSchema.extend({ id: SlotIdSchema.nullable() })).max(200),
});

/** Longest name sent to SmartThings for a machine. */
export const MAX_DEVICE_LABEL_LENGTH = 40;

/** `PATCH /api/admin/devices`: renames a machine in the SmartThings app. */
export const DeviceRelabelSchema = z.object({
  deviceId: z.string().max(64),
  label: z.string().trim().min(1).max(MAX_DEVICE_LABEL_LENGTH),
});

// --- Error log ------------------------------------------------------------------

export const MAX_REPORT_MESSAGE = 300;
export const MAX_REPORT_STACK = 4000;
export const MAX_REPORT_PAGE = 200;

/** `POST /api/laundry/errors`: an error a visitor's browser hit. */
export const BrowserErrorSchema = z.object({
  message: z.string().trim().min(1).max(MAX_REPORT_MESSAGE),
  stack: z.string().max(MAX_REPORT_STACK),
  page: z.string().max(MAX_REPORT_PAGE),
});

/** One line of the admin's error log. The same error again only raises `count`. */
export const LoggedErrorSchema = z.object({
  id: z.number(),
  source: z.enum(["server", "browser"]),
  message: z.string(),
  /** The rest of what was printed: the stack, mostly. */
  detail: z.string(),
  /** Browser errors only: the path it happened on. */
  page: z.string().nullable(),
  /** Browser errors only: the user agent. */
  browser: z.string().nullable(),
  count: z.number(),
  firstAt: z.string(),
  lastAt: z.string(),
});

/** `GET` and `DELETE /api/admin/errors`. */
export const ErrorLogResponseSchema = z.object({
  errors: z.array(LoggedErrorSchema),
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

/**
 * `POST /api/admin/push`: "subscribe" sends this browser every admin alert (Offline,
 * expired token, failed Samsung sign-in renewal), "cancel" stops them, "status" only reads.
 */
export const AdminPushRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("subscribe"), subscription: PushSubscriptionSchema }),
  z.object({ action: z.literal("cancel"), endpoint: PushSubscriptionSchema.shape.endpoint }),
  z.object({ action: z.literal("status"), endpoint: PushSubscriptionSchema.shape.endpoint }),
]);

export const AdminPushStateResponseSchema = z.object({
  /** This browser gets the admin alerts. */
  on: z.boolean(),
});

/** `GET /api/laundry/push`: the server's VAPID public key, or null when push isn't set up. */
export const PushConfigResponseSchema = z.object({
  publicKey: z.string().nullable(),
});
