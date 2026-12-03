import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { openText, sealText } from "./crypto";
import { SlidingWindow } from "./rate-limit";

/**
 * Admin sign-in for the log page and token management. One account, set with
 * LAUNDRY_ADMIN_USER and LAUNDRY_ADMIN_PASSWORD in .env.local. Without both,
 * nobody can sign in. A signed-in browser holds an encrypted, HttpOnly cookie.
 */

const PURPOSE = "laundry-admin/v1";
export const ADMIN_MAX_AGE_SECONDS = 12 * 60 * 60;
const MAX_COOKIE_LENGTH = 1000;

// Secure (https) requests get the stricter __Host- cookie. Plain http://localhost
// cannot set Secure cookies in every browser, so it falls back to a normal name.
const SECURE_COOKIE = "__Host-laundry-admin";
const PLAIN_COOKIE = "laundry-admin";

const AdminCookieSchema = z.object({ user: z.string(), expiresAt: z.number() });

interface Credentials {
  user: string;
  password: string;
}

/** The configured admin account, or null if sign-in is not set up. */
export function adminCredentials(): Credentials | null {
  const user = process.env.LAUNDRY_ADMIN_USER;
  const password = process.env.LAUNDRY_ADMIN_PASSWORD;

  return user && password ? { user, password } : null;
}

/** Compares without leaking where the strings differ or how long they are. */
function sameText(a: string, b: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();

  return timingSafeEqual(digest(a), digest(b));
}

/** True when both the user and password match the configured account. */
export function checkCredentials(expected: Credentials, user: string, password: string): boolean {
  // Check both, so a wrong user takes as long as a wrong password.
  const userOk = sameText(user, expected.user);
  const passwordOk = sameText(password, expected.password);

  return userOk && passwordOk;
}

// --- Failed sign-in throttle ------------------------------------------------
// Counted per client, so someone guessing from one address can't lock the admin
// out everywhere. A looser cap over all clients still slows guessing spread over
// many addresses.

const MAX_FAILURES = 5;
const MAX_FAILURES_ALL_CLIENTS = 50;
const FAILURE_WINDOW_MS = 10 * 60_000;
const LOCKOUT_MS = 5 * 60_000;

/** The lock key for the cap over all clients; no client address looks like this. */
const ALL_CLIENTS = "*";

interface Throttle {
  failures: SlidingWindow;
  allFailures: SlidingWindow;
  /** Lock end per client, and for ALL_CLIENTS. Expired entries are dropped as they are seen. */
  lockedUntil: Map<string, number>;
}

declare global {
  var __laundryAdminThrottle: Throttle | undefined;
}

const throttle: Throttle = (globalThis.__laundryAdminThrottle ??= {
  failures: new SlidingWindow(MAX_FAILURES, FAILURE_WINDOW_MS),
  allFailures: new SlidingWindow(MAX_FAILURES_ALL_CLIENTS, FAILURE_WINDOW_MS),
  lockedUntil: new Map(),
});

function secondsLeft(key: string, now: number): number {
  const until = throttle.lockedUntil.get(key) ?? 0;

  if (until <= now) throttle.lockedUntil.delete(key);

  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Seconds until `client` may try signing in again, or 0. */
export function lockoutSeconds(client: string, now = Date.now()): number {
  return Math.max(secondsLeft(client, now), secondsLeft(ALL_CLIENTS, now));
}

export function recordFailure(client: string, now = Date.now()) {
  if (throttle.failures.add(client, now) >= MAX_FAILURES) {
    throttle.lockedUntil.set(client, now + LOCKOUT_MS);
    throttle.failures.forget(client);
  }

  if (throttle.allFailures.add(ALL_CLIENTS, now) >= MAX_FAILURES_ALL_CLIENTS) {
    throttle.lockedUntil.set(ALL_CLIENTS, now + LOCKOUT_MS);
    throttle.allFailures.clear();
  }
}

export function recordSuccess(client: string) {
  throttle.failures.forget(client);
}

/** Test helper. */
export function resetThrottle() {
  throttle.failures.clear();
  throttle.allFailures.clear();
  throttle.lockedUntil.clear();
}

// --- Cookie -----------------------------------------------------------------

export function sealAdmin(user: string, secret: string, now = Date.now()): Promise<string> {
  return sealText(JSON.stringify({ user, expiresAt: now + ADMIN_MAX_AGE_SECONDS * 1000 }), secret, PURPOSE);
}

/** True only if the cookie decrypts, hasn't expired, and names the account that is configured now. */
export async function openAdmin(value: string | undefined, secret: string, now = Date.now()): Promise<boolean> {
  const expected = adminCredentials();

  if (!expected || !value || value.length > MAX_COOKIE_LENGTH) return false;

  const plain = await openText(value, secret, PURPOSE);

  if (plain === null) return false;

  try {
    const cookie = AdminCookieSchema.safeParse(JSON.parse(plain));

    return cookie.success && cookie.data.expiresAt > now && sameText(cookie.data.user, expected.user);
  } catch {
    return false;
  }
}

const cookieName = (secure: boolean) => (secure ? SECURE_COOKIE : PLAIN_COOKIE);
const cookieAttributes = (secure: boolean) => `Path=/; HttpOnly;${secure ? " Secure;" : ""} SameSite=Strict`;

export function adminCookie(value: string, secure: boolean): string {
  return `${cookieName(secure)}=${value}; ${cookieAttributes(secure)}; Max-Age=${ADMIN_MAX_AGE_SECONDS}`;
}

export function clearedAdminCookie(secure: boolean): string {
  return `${cookieName(secure)}=; ${cookieAttributes(secure)}; Max-Age=0`;
}

function readAdminCookie(request: Request, secure: boolean): string | undefined {
  const prefix = `${cookieName(secure)}=`;

  return (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

/** Whether `request` comes from a signed-in admin. */
export function isAdmin(request: Request, ctx: { secure: boolean; sessionKey: string }): Promise<boolean> {
  return openAdmin(readAdminCookie(request, ctx.secure), ctx.sessionKey);
}
