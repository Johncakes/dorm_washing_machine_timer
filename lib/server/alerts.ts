import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { PushSubscriptionJson } from "@/lib/laundry/types";
import type { OutageReason } from "./recorder";
import type { PushPayload, PushSender } from "./push";

/**
 * Push alerts for the admin: the dashboard went Offline (or came back), a pasted
 * SmartThings token is about to expire or did, or a Samsung sign-in stopped
 * renewing. Any browser the admin turned alerts on in gets every alert; the list
 * lives in the usage log database next to the residents' requests.
 */

/** Browsers kept at once. Turning alerts on in another one drops the oldest. */
export const MAX_ADMIN_BROWSERS = 10;

/** The dashboard has to stay Offline this long before the admin hears about it, so one missed poll doesn't alert. */
export const OFFLINE_ALERT_AFTER_MS = 60_000;

/** A pasted token gets a warning this long before its 24 hours are up. */
export const EXPIRY_WARNING_MS = 60 * 60_000;

/** Renewing a Samsung sign-in has to keep failing (without being refused outright) this long before an alert. */
export const REFRESH_ALERT_AFTER_MS = 10 * 60_000;

// --- Stored browsers ----------------------------------------------------------------

const AdminRowSchema = z.object({ endpoint: z.string(), p256dh: z.string(), auth: z.string() });

export function addAdminBrowser(db: DatabaseSync, subscription: PushSubscriptionJson, at: string) {
  db.prepare(
    `INSERT INTO admin_push (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`,
  ).run(subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth, at);

  db.prepare(
    "DELETE FROM admin_push WHERE endpoint NOT IN (SELECT endpoint FROM admin_push ORDER BY created_at DESC, endpoint LIMIT ?)",
  ).run(MAX_ADMIN_BROWSERS);
}

export function removeAdminBrowser(db: DatabaseSync, endpoint: string) {
  db.prepare("DELETE FROM admin_push WHERE endpoint = ?").run(endpoint);
}

export function isAdminBrowser(db: DatabaseSync, endpoint: string): boolean {
  return db.prepare("SELECT 1 FROM admin_push WHERE endpoint = ?").get(endpoint) !== undefined;
}

function adminBrowsers(db: DatabaseSync): PushSubscriptionJson[] {
  return z
    .array(AdminRowSchema)
    .parse(db.prepare("SELECT endpoint, p256dh, auth FROM admin_push").all())
    .map((row) => ({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }));
}

/**
 * Sends `payload` to every admin browser. A browser whose push service says it is
 * gone (404/410) is removed; other failures are logged. Resolves with how many were accepted.
 */
export async function alertAdmin(db: DatabaseSync, payload: PushPayload, send: PushSender): Promise<number> {
  const browsers = adminBrowsers(db);
  const results = await Promise.allSettled(browsers.map((browser) => send(browser, JSON.stringify(payload))));
  let accepted = 0;

  results.forEach((result, i) => {
    const endpoint = browsers[i]?.endpoint;

    if (result.status === "rejected") console.error("[laundry] admin alert failed:", result.reason);
    else if (result.value >= 200 && result.value < 300) accepted++;
    else if ((result.value === 404 || result.value === 410) && endpoint) removeAdminBrowser(db, endpoint);
    else console.error(`[laundry] push service answered ${result.value} to an admin alert`);
  });

  return accepted;
}

// --- Messages -----------------------------------------------------------------------

const LIVE_TAG = "admin-live";
const accountTag = (accountId: number) => `admin-account-${accountId}`;

/** What each outage reason in the usage log means, for the Offline alert. */
const OFFLINE_REASONS = {
  no_token: "연결된 SmartThings 계정이 없어요.",
  token_expired: "SmartThings 연결이 끊겼어요.",
  plan_required: "SmartThings 유료 플랜이 필요해요.",
  rate_limited: "SmartThings 요청 한도에 걸렸어요.",
  upstream_error: "SmartThings가 응답하지 않아요.",
} satisfies Partial<Record<OutageReason, string>>;

const isExplained = (reason: string): reason is keyof typeof OFFLINE_REASONS => Object.hasOwn(OFFLINE_REASONS, reason);

/** `reason` is the open outage's, as the usage log records it. */
export function offlinePayload(reason: string | null): PushPayload {
  const body = reason !== null && isExplained(reason) ? OFFLINE_REASONS[reason] : "";

  return { title: "대시보드 Offline", body, tag: LIVE_TAG, url: "/" };
}

export function backLivePayload(): PushPayload {
  return { title: "대시보드 다시 Live", body: "", tag: LIVE_TAG, url: "/" };
}

/** Why an account lost its token, as the admin is told. */
export type LostToken = "token" | "login" | "removed";

const LOST_TOKEN: Record<LostToken, { title: string; body: string }> = {
  token: { title: "SmartThings 토큰 만료", body: "새 토큰을 연결해 주세요." },
  login: { title: "Samsung 로그인 갱신 실패", body: "다시 로그인해 주세요." },
  removed: { title: "Samsung 연결 해제됨", body: "SmartThings 앱에서 연결이 해제됐어요. 다시 로그인해 주세요." },
};

export function lostTokenPayload(account: { id: number; name: string }, why: LostToken): PushPayload {
  const { title, body } = LOST_TOKEN[why];

  return { title, body: `${account.name}: ${body}`, tag: accountTag(account.id), url: "/" };
}

export function expiringPayload(account: { id: number; name: string }, minutesLeft: number): PushPayload {
  return {
    title: "SmartThings 토큰 곧 만료",
    body: `${account.name}: ${Math.max(1, minutesLeft)}분 뒤에 만료돼요.`,
    tag: accountTag(account.id),
    url: "/",
  };
}

export function refreshFailingPayload(account: { id: number; name: string }): PushPayload {
  return {
    title: "Samsung 로그인 갱신 실패",
    body: `${account.name}: 갱신이 계속 실패하고 있어요.`,
    tag: accountTag(account.id),
    url: "/",
  };
}

// --- Offline watch ------------------------------------------------------------------

/** Tracks whether the dashboard is Live, to alert once it has been Offline a while and once more when it recovers. */
export class LiveWatch {
  /** When the dashboard last went Offline (ms); null while Live or before the first look. */
  private offlineSince: number | null = null;
  private alerted = false;

  /** Feeds one look at the dashboard. Returns what to tell the admin, if anything. */
  observe(live: boolean, now: number): "offline" | "live" | null {
    if (live) {
      const recovered = this.alerted;

      this.offlineSince = null;
      this.alerted = false;

      return recovered ? "live" : null;
    }

    // Offline from the start (a restart with no working token) counts from the first look.
    this.offlineSince ??= now;

    if (this.alerted || now - this.offlineSince < OFFLINE_ALERT_AFTER_MS) return null;

    this.alerted = true;

    return "offline";
  }
}
