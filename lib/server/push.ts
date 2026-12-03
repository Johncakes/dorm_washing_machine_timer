import "server-only";
import type { DatabaseSync } from "node:sqlite";
import webpush from "web-push";
import { z } from "zod";
import { KIND_LABELS } from "@/lib/laundry/format";
import type { LiveMachineState, PushMachine, PushSubscriptionJson } from "@/lib/laundry/types";
import { SlidingWindow } from "./rate-limit";

/**
 * Web Push for "this machine finished". A browser asks for a notification for a
 * machine that is running or paused; the poller sends it the first time it reads
 * that machine as ready again, then forgets the request. While it waits, the
 * browser is also told each time the machine's remaining time goes up. Requests live in the
 * usage log database, so a server restart in between doesn't lose them.
 */

/** A request nobody's notification answered in this long (say, the machine went offline for good) is dropped. */
const SUBSCRIPTION_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** How long a push service keeps trying to deliver: a "your laundry is done" an hour late is still useful. */
const PUSH_TTL_SECONDS = 60 * 60;

/**
 * Push services the major browsers use. The server sends to whatever endpoint a
 * browser hands it, so anything else is refused rather than letting a visitor
 * point the server at an arbitrary URL.
 */
const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com", // Chrome, Edge, Samsung Internet, other Chromium browsers
  "push.services.mozilla.com", // Firefox
  "push.apple.com", // Safari, iOS home-screen apps
  "notify.windows.com", // Legacy Edge
];

export function isPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    const host = url.hostname.toLowerCase();

    return url.protocol === "https:" && PUSH_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

// --- Configuration ----------------------------------------------------------------

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  /** `mailto:` or `https:` contact the push services can reach if something goes wrong. */
  subject: string;
}

const base64UrlBytes = (value: string) => (/^[A-Za-z0-9_-]+$/.test(value) ? Buffer.from(value, "base64url").length : 0);

/**
 * The VAPID keys from LAUNDRY_VAPID_PUBLIC_KEY / LAUNDRY_VAPID_PRIVATE_KEY, with
 * LAUNDRY_VAPID_SUBJECT as the contact (or `https://` plus the first
 * LAUNDRY_ALLOWED_HOSTS name). Null when any of it is missing or malformed: push is then off.
 */
export function vapidConfig(env: Partial<NodeJS.ProcessEnv> = process.env): VapidConfig | null {
  const publicKey = env.LAUNDRY_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = env.LAUNDRY_VAPID_PRIVATE_KEY?.trim() ?? "";
  const host = env.LAUNDRY_ALLOWED_HOSTS?.split(",")[0]?.trim();
  const subject = env.LAUNDRY_VAPID_SUBJECT?.trim() || (host ? `https://${host}` : "");

  // An uncompressed P-256 public key is 65 bytes, the private key 32.
  if (base64UrlBytes(publicKey) !== 65 || base64UrlBytes(privateKey) !== 32) return null;

  if (!/^(mailto:|https:\/\/)\S+$/.test(subject)) return null;

  return { publicKey, privateKey, subject };
}

// --- Stored requests ----------------------------------------------------------------

const MachineRowSchema = z.object({ kind: z.enum(["washer", "dryer"]), number: z.number() });

const SubscriptionRowSchema = MachineRowSchema.extend({ endpoint: z.string(), p256dh: z.string(), auth: z.string() });

/** Asks for one notification when `machine` next finishes. Asking again just renews it. */
export function addSubscription(db: DatabaseSync, subscription: PushSubscriptionJson, machine: PushMachine, at: string) {
  db.prepare(
    `INSERT INTO push_subscriptions (endpoint, kind, number, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (endpoint, kind, number) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`,
  ).run(subscription.endpoint, machine.kind, machine.id, subscription.keys.p256dh, subscription.keys.auth, at);
}

/** Sign-ups one client may make in ten minutes; a person sets a handful, a script many. */
const SIGNUPS_PER_CLIENT = 20;
const SIGNUP_WINDOW_MS = 10 * 60_000;

/** Browsers that may wait on one machine at once, so fake sign-ups can't pile up sends for one cycle. */
export const MAX_SUBSCRIBERS_PER_MACHINE = 30;

const signups = new SlidingWindow(SIGNUPS_PER_CLIENT, SIGNUP_WINDOW_MS);

export const signupLimitReached = (client: string, now = Date.now()) => signups.isFull(client, now);

export function recordSignup(client: string, now = Date.now()) {
  signups.add(client, now);
}

/** Test helper. */
export function resetSignupLimit() {
  signups.clear();
}

/** How many other browsers wait on `machine`, leaving out `endpoint` itself. */
export function otherSubscribers(db: DatabaseSync, machine: PushMachine, endpoint: string): number {
  return z
    .object({ n: z.number() })
    .parse(
      db
        .prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE kind = ? AND number = ? AND endpoint != ?")
        .get(machine.kind, machine.id, endpoint),
    ).n;
}

export function removeSubscription(db: DatabaseSync, endpoint: string, machine: PushMachine) {
  db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND kind = ? AND number = ?").run(endpoint, machine.kind, machine.id);
}

/** The machines one browser is waiting on, washers first. */
export function waitingMachines(db: DatabaseSync, endpoint: string): PushMachine[] {
  return z
    .array(MachineRowSchema)
    .parse(db.prepare("SELECT kind, number FROM push_subscriptions WHERE endpoint = ? ORDER BY kind DESC, number").all(endpoint))
    .map((row) => ({ kind: row.kind, id: row.number }));
}

/** One notification to send. */
export interface PushJob {
  subscription: PushSubscriptionJson;
  machine: PushMachine;
  payload: PushPayload;
}

const jobFor = (row: z.infer<typeof SubscriptionRowSchema>, payload: PushPayload): PushJob => ({
  subscription: { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
  machine: { kind: row.kind, id: row.number },
  payload,
});

/**
 * Takes out every request for a machine this poll reads as ready, and drops
 * requests older than a day. The rows are deleted before anything is sent, so
 * an overlapping poll can't send the same notification twice.
 */
export function claimFinished(
  db: DatabaseSync,
  readings: readonly Pick<LiveMachineState, "kind" | "id" | "status">[],
  at: string,
  placeOf: PlaceOf = () => undefined,
): PushJob[] {
  const select = db.prepare("SELECT endpoint, kind, number, p256dh, auth FROM push_subscriptions WHERE kind = ? AND number = ?");
  const remove = db.prepare("DELETE FROM push_subscriptions WHERE kind = ? AND number = ?");
  const jobs: PushJob[] = [];

  db.exec("BEGIN");

  try {
    db.prepare("DELETE FROM push_subscriptions WHERE created_at < ?").run(
      new Date(Date.parse(at) - SUBSCRIPTION_LIFETIME_MS).toISOString(),
    );

    for (const reading of readings) {
      if (reading.status !== "ready") continue;

      for (const row of z.array(SubscriptionRowSchema).parse(select.all(reading.kind, reading.id)))
        jobs.push(jobFor(row, finishedPayload(reading, placeOf(reading))));

      remove.run(reading.kind, reading.id);
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return jobs;
}

/** A machine whose remaining time went up in this poll. */
export interface TimeIncrease extends PushMachine {
  /** Minutes added by this increase. */
  minutes: number;
  /** Minutes left after it, if reported. */
  remaining: number | null;
}

/** "Time went up" notifications for everyone waiting on those machines. Their finish requests stay. */
export function increaseJobs(db: DatabaseSync, increases: readonly TimeIncrease[]): PushJob[] {
  const select = db.prepare("SELECT endpoint, kind, number, p256dh, auth FROM push_subscriptions WHERE kind = ? AND number = ?");

  return increases.flatMap((increase) =>
    z
      .array(SubscriptionRowSchema)
      .parse(select.all(increase.kind, increase.id))
      .map((row) => jobFor(row, increasedPayload(increase))),
  );
}

// --- Sending ----------------------------------------------------------------------

/** What the service worker (`public/sw.js`) turns into a notification. */
export interface PushPayload {
  title: string;
  body: string;
  /** Replaces an older notification for the same machine instead of stacking. */
  tag: string;
  url: string;
}

const machineTag = (machine: PushMachine) => `laundry-${machine.kind}-${machine.id}`;

/** Where a machine stands, as the dashboard shows it: its area and its name in that row. */
export interface MachinePlace {
  area: string;
  name: string;
}

/** Looks up a machine's place in the current machine list; undefined when it isn't on it. */
export type PlaceOf = (machine: PushMachine) => MachinePlace | undefined;

/** "다산관 3번 세탁기 끝났어요", or "3번 세탁기 끝났어요" when the machine's area isn't known. */
export function finishedPayload(machine: PushMachine, place?: MachinePlace): PushPayload {
  const name = place?.name ?? String(machine.id);
  const number = /^\d+$/.test(name) ? `${name}번` : name;
  const where = place ? `${place.area}관 ${number}` : number;

  return {
    title: `${where} ${KIND_LABELS[machine.kind]} 끝났어요`,
    body: "",
    tag: machineTag(machine),
    url: "/",
  };
}

export function increasedPayload(increase: TimeIncrease): PushPayload {
  const name = `${KIND_LABELS[increase.kind]} ${increase.id}`;
  const left = increase.remaining !== null ? ` 이제 ${increase.remaining}분 남았어요.` : "";

  return {
    title: `${name} 시간 +${increase.minutes}분`,
    body: `${name}번의 남은 시간이 ${increase.minutes}분 늘었어요.${left}`,
    tag: machineTag(increase),
    url: "/",
  };
}

/** Delivers one payload. Resolves with the push service's HTTP status; throws only when it couldn't be reached. */
export type PushSender = (subscription: PushSubscriptionJson, payload: string) => Promise<number>;

const StatusErrorSchema = z.object({ statusCode: z.number() });

/** Sends through the `web-push` library, signed with the server's VAPID keys. */
export function webPushSender(config: VapidConfig): PushSender {
  return async (subscription, payload) => {
    try {
      const result = await webpush.sendNotification(subscription, payload, {
        vapidDetails: config,
        TTL: PUSH_TTL_SECONDS,
        urgency: "high",
      });

      return result.statusCode;
    } catch (error) {
      // web-push throws for any non-2xx answer; the status is what matters.
      const status = StatusErrorSchema.safeParse(error);

      if (status.success) return status.data.statusCode;

      throw error;
    }
  };
}

/**
 * Sends every job. Failures are logged and otherwise ignored: a finish request is
 * already gone, a missed "time went up" is not worth retrying, and a browser that unsubscribed (404/410) has nothing to retry.
 * Resolves with how many were accepted.
 */
export async function deliver(jobs: readonly PushJob[], send: PushSender): Promise<number> {
  const results = await Promise.allSettled(jobs.map((job) => send(job.subscription, JSON.stringify(job.payload))));

  let accepted = 0;

  for (const result of results) {
    if (result.status === "rejected") console.error("[laundry] push delivery failed:", result.reason);
    else if (result.value >= 200 && result.value < 300) accepted++;
    else if (result.value !== 404 && result.value !== 410) console.error(`[laundry] push service answered ${result.value}`);
  }

  return accepted;
}
