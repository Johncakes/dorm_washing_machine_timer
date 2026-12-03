import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { openText, sealText } from "./crypto";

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
// There is one account, so failures are counted globally.

const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 10 * 60_000;
const LOCKOUT_MS = 5 * 60_000;

interface Throttle {
  failures: number[];
  lockedUntil: number;
}

declare global {
  var __laundryAdminThrottle: Throttle | undefined;
}

const throttle: Throttle = (globalThis.__laundryAdminThrottle ??= { failures: [], lockedUntil: 0 });

/** Seconds until sign-in is allowed again, or 0. */
export function lockoutSeconds(now = Date.now()): number {
  return Math.max(0, Math.ceil((throttle.lockedUntil - now) / 1000));
}

export function recordFailure(now = Date.now()) {
  throttle.failures = [...throttle.failures.filter((at) => now - at < FAILURE_WINDOW_MS), now];

  if (throttle.failures.length >= MAX_FAILURES) {
    throttle.lockedUntil = now + LOCKOUT_MS;
    throttle.failures = [];
  }
}

export function recordSuccess() {
  throttle.failures = [];
}

/** Test helper. */
export function resetThrottle() {
  throttle.failures = [];
  throttle.lockedUntil = 0;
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
