import "server-only";
import { randomBytes } from "node:crypto";
import { apiError } from "./responses";
import { isValidSessionKey } from "./crypto";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Extra hostnames from LAUNDRY_ALLOWED_HOSTS (comma-separated), such as a Tailscale
 * MagicDNS name. Only list names reachable from networks you trust.
 */
export function allowedHosts(env: string | undefined = process.env.LAUNDRY_ALLOWED_HOSTS): Set<string> {
  const extra = (env ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  return new Set([...LOCAL_HOSTS, ...extra]);
}

export interface RequestContext {
  secure: boolean;
  /** Who is asking, for per-client limits: see clientAddress. */
  client: string;
  /** Encrypts the admin cookie and the stored token. */
  sessionKey: string;
}

declare global {
  // Temporary session key when LAUNDRY_SESSION_KEY is unset; on globalThis so every route bundle shares it.
  var __laundryTempKey: string | undefined;
}

/** LAUNDRY_SESSION_KEY from .env.local, or a per-process temporary key if it is unset. Null if it is set but invalid. */
export function serverKey(): string | null {
  const configured = process.env.LAUNDRY_SESSION_KEY;

  if (configured) return isValidSessionKey(configured) ? configured : null;

  if (!globalThis.__laundryTempKey) {
    console.warn(
      "[laundry] LAUNDRY_SESSION_KEY is not set. Using a temporary key; admin sign-ins end and the SmartThings token is not kept across restarts. Run `npm run gen-key >> .env.local` to keep them.",
    );
    globalThis.__laundryTempKey = randomBytes(32).toString("hex");
  }

  return globalThis.__laundryTempKey;
}

const requestHost = (request: Request) => (request.headers.get("host") ?? new URL(request.url).host).toLowerCase();

function isAllowedHost(request: Request): boolean {
  return allowedHosts().has(requestHost(request).replace(/:\d+$/, ""));
}

/**
 * The client's address as the proxy in front saw it. Caddy replaces any
 * X-Forwarded-For a client sends with the address it connected from, and proxies
 * that append put the address they saw last, so the rightmost entry is the one to
 * trust. Without a proxy (local use) every request counts as one client.
 */
export function clientAddress(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
}

/** Where the browser thinks it is talking to. */
interface PublicOrigin {
  origin: string;
  secure: boolean;
}

/**
 * The origin the browser used. Behind an HTTPS proxy such as `tailscale serve`, the
 * app itself is reached over http, so the proxy's X-Forwarded-Proto wins. Browsers
 * can't set that header, so it doesn't weaken the same-origin check.
 */
export function publicOrigin(request: Request): PublicOrigin {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwarded === "https" || forwarded === "http" ? `${forwarded}:` : new URL(request.url).protocol;

  return { origin: `${protocol}//${requestHost(request)}`, secure: protocol === "https:" };
}

/**
 * Shared checks for every /api/laundry route. Returns an error Response to send
 * as-is, or the context the route needs.
 *
 * - Host must be localhost or listed in LAUNDRY_ALLOWED_HOSTS: blocks DNS-rebinding pages.
 * - Mutations must be same-origin JSON: blocks cross-site form posts.
 */
export function guard(request: Request, { mutation = false } = {}): Response | RequestContext {
  if (!isAllowedHost(request)) return apiError("LOCAL_ONLY", "이 서버는 이 컴퓨터에서만 사용할 수 있어요.", 403);

  const key = serverKey();

  if (!key) return apiError("SERVER_SETUP", "서버 연결 설정이 준비되지 않았어요. LAUNDRY_SESSION_KEY 값을 확인해 주세요.", 503);

  const { origin, secure } = publicOrigin(request);

  if (mutation) {
    if (request.headers.get("origin") !== origin) return apiError("ORIGIN_REJECTED", "사이트에서 직접 연결해 주세요.", 403);

    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return apiError("CONTENT_TYPE", "올바르지 않은 요청이에요.", 415);
  }

  return { secure, client: clientAddress(request), sessionKey: key };
}
