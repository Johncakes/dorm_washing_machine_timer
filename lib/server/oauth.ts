import "server-only";
import { createHash, createPublicKey, verify, X509Certificate } from "node:crypto";
import { z } from "zod";
import { DEVICE_ID_PATTERN } from "./devices";
import { UpstreamError } from "./smartthings";

/**
 * SmartThings "API Access App" (OAuth 2.0) support: the admin signs in to Samsung
 * once, and the server keeps a refresh token, so nobody has to paste a 24-hour
 * personal token any more. The same app gets a webhook: Samsung POSTs device
 * events to /api/smartthings/webhook, so the poller only has to resync now and
 * then instead of reading every machine every 10 seconds.
 *
 * Needs LAUNDRY_ST_CLIENT_ID and LAUNDRY_ST_CLIENT_SECRET from the app registered
 * in the SmartThings developer console (Service Integrations).
 */

const OAUTH_BASE = "https://api.smartthings.com/oauth";
const INSTALLED_APPS = "https://api.smartthings.com/v1/installedapps";
const KEY_HOST = "https://key.smartthings.com";
const TIMEOUT_MS = 8_000;

/**
 * Reading devices, plus writing them only to rename a machine from the admin page
 * (`PUT /devices/{id}` label). Nothing is ever controlled: no `x:devices`.
 * An account signed in before `w:devices:*` was asked for can still read; renaming
 * with it fails until the admin signs in again.
 */
export const OAUTH_SCOPES = "r:devices:* w:devices:*";

export const CALLBACK_PATH = "/api/smartthings/callback";

interface OAuthConfig {
  clientId: string;
  clientSecret: string;
}

/** The registered app's credentials, or null when this server isn't set up for OAuth. */
export function oauthConfig(env = process.env): OAuthConfig | null {
  const clientId = env.LAUNDRY_ST_CLIENT_ID?.trim();
  const clientSecret = env.LAUNDRY_ST_CLIENT_SECRET?.trim();

  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Where the admin is sent to sign in to Samsung and allow the app. */
export function authorizeUrl(config: OAuthConfig, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: OAUTH_SCOPES,
    state,
  });

  return `${OAUTH_BASE}/authorize?${params}`;
}

/** What the server keeps from a token response. */
export interface Grant {
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since epoch. */
  expiresAt: number;
  installedAppId: string;
}

export const GrantSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number(),
  installedAppId: z.string().regex(DEVICE_ID_PATTERN),
});

const TokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
  installed_app_id: z.string().regex(DEVICE_ID_PATTERN),
});

async function tokenRequest(config: OAuthConfig, body: Record<string, string>, now: number): Promise<Grant> {
  let response: Response;

  try {
    response = await fetch(`${OAUTH_BASE}/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams({ ...body, client_id: config.clientId }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "manual",
      cache: "no-store",
    });
  } catch {
    throw new UpstreamError(503);
  }

  // A refused code or refresh token means the admin has to sign in again: treat it like an expired token.
  if (response.status === 400 || response.status === 401) throw new UpstreamError(401);

  if (!response.ok) throw new UpstreamError(response.status >= 500 ? 503 : 502);

  const parsed = TokenResponseSchema.safeParse(await response.json().catch(() => null));

  if (!parsed.success) throw new UpstreamError(502);

  const { access_token, refresh_token, expires_in, installed_app_id } = parsed.data;

  return { accessToken: access_token, refreshToken: refresh_token, expiresAt: now + expires_in * 1000, installedAppId: installed_app_id };
}

/** Trades the code from the sign-in redirect for tokens. */
export function exchangeCode(config: OAuthConfig, code: string, redirectUri: string, now = Date.now()): Promise<Grant> {
  return tokenRequest(config, { grant_type: "authorization_code", code, redirect_uri: redirectUri }, now);
}

/** Gets a new access token. Refresh tokens are single-use: the returned grant replaces the old one entirely. */
export function refreshGrant(config: OAuthConfig, refreshToken: string, now = Date.now()): Promise<Grant> {
  return tokenRequest(config, { grant_type: "refresh_token", refresh_token: refreshToken }, now);
}

// --- Event subscriptions ------------------------------------------------------

/** One subscription to create, as the installed-app subscriptions API takes it. */
type SubscriptionRequest = { sourceType: "DEVICE"; device: object } | { sourceType: "DEVICE_HEALTH"; deviceHealth: object };

async function installedAppRequest(token: string, installedAppId: string, method: "POST" | "DELETE", body?: SubscriptionRequest) {
  if (!DEVICE_ID_PATTERN.test(installedAppId)) throw new UpstreamError(404);

  let response: Response;

  try {
    response = await fetch(`${INSTALLED_APPS}/${installedAppId}/subscriptions`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json;charset=utf-8" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "manual",
      cache: "no-store",
    });
  } catch {
    throw new UpstreamError(503);
  }

  if (!response.ok) throw new UpstreamError(response.status);
}

/** The subscription name events come back with, so stray deliveries can be told apart. */
export const SUBSCRIPTION_NAME = "laundry";
const HEALTH_SUBSCRIPTION_NAME = "laundry_health";

/**
 * Replaces the app's subscriptions with one per machine (every attribute change)
 * plus one for the machines' online/offline changes. Costs 2 + machines calls,
 * only when an account connects or its machine list changes.
 */
export async function subscribeToMachines(token: string, installedAppId: string, deviceIds: readonly string[]) {
  await installedAppRequest(token, installedAppId, "DELETE");

  for (const deviceId of deviceIds) {
    await installedAppRequest(token, installedAppId, "POST", {
      sourceType: "DEVICE",
      device: {
        deviceId,
        componentId: "main",
        capability: "*",
        attribute: "*",
        stateChangeOnly: true,
        subscriptionName: SUBSCRIPTION_NAME,
      },
    });
  }

  // Online/offline changes are nice to have; the resync reads health too, so a refusal here is not fatal.
  if (deviceIds.length > 0)
    await installedAppRequest(token, installedAppId, "POST", {
      sourceType: "DEVICE_HEALTH",
      deviceHealth: { deviceIds, subscriptionName: HEALTH_SUBSCRIPTION_NAME },
    }).catch((error) => console.warn("[laundry] SmartThings health subscription refused:", error));
}

// --- Webhook deliveries -------------------------------------------------------

/** One device attribute change pushed by Samsung. */
export interface DeviceEvent {
  kind: "attribute";
  deviceId: string;
  componentId: string;
  capability: string;
  attribute: string;
  value: z.infer<ReturnType<typeof z.json>> | null;
  unit?: string;
  at: string;
}

/** A device going online or offline. */
export interface HealthEvent {
  kind: "health";
  deviceId: string;
  state: string;
  at: string;
}

export type WebhookEvent = DeviceEvent | HealthEvent;

const NAME = z.string().min(1).max(128);

const DeviceEventSchema = z.object({
  eventType: z.literal("DEVICE_EVENT"),
  eventTime: z.string().optional(),
  deviceEvent: z.object({
    deviceId: z.string().regex(DEVICE_ID_PATTERN),
    componentId: NAME,
    capability: NAME,
    attribute: NAME,
    value: z.json().optional(),
    unit: z.string().optional().catch(undefined),
  }),
});

const HealthEventSchema = z.object({
  eventType: z.literal("DEVICE_HEALTH_EVENT"),
  eventTime: z.string().optional(),
  deviceHealthEvent: z.object({
    deviceId: z.string().regex(DEVICE_ID_PATTERN),
    status: z.string().max(32),
  }),
});

const LifecycleEventSchema = z.object({
  eventType: z.literal("INSTALLED_APP_LIFECYCLE_EVENT"),
  installedAppLifecycleEvent: z.object({ installedAppId: z.string(), lifecycle: z.string() }),
});

// API Access Apps label deliveries with `messageType`; older webhook SmartApps used `lifecycle`. Either is read.
const WebhookBodySchema = z.object({
  messageType: z.string().optional(),
  lifecycle: z.string().optional(),
  confirmationData: z.object({ confirmationUrl: z.string() }).optional(),
  pingData: z.object({ challenge: z.string().max(256) }).optional(),
  eventData: z
    .object({
      installedApp: z.object({ installedAppId: z.string() }).optional(),
      events: z.array(z.unknown()).catch([]),
    })
    .optional(),
});

/** What a webhook POST asks for. */
export type WebhookMessage =
  | { type: "confirmation"; confirmationUrl: string }
  | { type: "ping"; challenge: string }
  | { type: "events"; installedAppId: string | null; events: WebhookEvent[]; removed: string[] }
  | { type: "ignored" };

/** Reads a webhook body. Unknown event types are skipped, never an error. */
export function parseWebhook(text: string, now = new Date().toISOString()): WebhookMessage {
  let json: z.infer<ReturnType<typeof z.json>>;

  try {
    json = JSON.parse(text);
  } catch {
    return { type: "ignored" };
  }

  const body = WebhookBodySchema.safeParse(json);

  if (!body.success) return { type: "ignored" };

  const { confirmationData, pingData, eventData } = body.data;
  const messageType = body.data.messageType ?? body.data.lifecycle;

  if (messageType === "CONFIRMATION" && confirmationData)
    return { type: "confirmation", confirmationUrl: confirmationData.confirmationUrl };

  if (messageType === "PING" && pingData) return { type: "ping", challenge: pingData.challenge };

  if (messageType !== "EVENT" || !eventData) return { type: "ignored" };

  const events: WebhookEvent[] = [];
  const removed: string[] = [];

  for (const item of eventData.events) {
    const device = DeviceEventSchema.safeParse(item);

    if (device.success) {
      const { deviceEvent: e, eventTime } = device.data;

      events.push({
        kind: "attribute",
        deviceId: e.deviceId,
        componentId: e.componentId,
        capability: e.capability,
        attribute: e.attribute,
        value: e.value ?? null,
        ...(e.unit !== undefined && { unit: e.unit }),
        at: eventTime ?? now,
      });
      continue;
    }

    const health = HealthEventSchema.safeParse(item);

    if (health.success) {
      events.push({
        kind: "health",
        deviceId: health.data.deviceHealthEvent.deviceId,
        state: health.data.deviceHealthEvent.status,
        at: health.data.eventTime ?? now,
      });
      continue;
    }

    const lifecycle = LifecycleEventSchema.safeParse(item);

    if (lifecycle.success && lifecycle.data.installedAppLifecycleEvent.lifecycle === "DELETE")
      removed.push(lifecycle.data.installedAppLifecycleEvent.installedAppId);
  }

  return { type: "events", installedAppId: eventData.installedApp?.installedAppId ?? null, events, removed };
}

/** Only ever follow a confirmation link that goes back to SmartThings itself. */
export function isSmartThingsUrl(value: string): boolean {
  try {
    const url = new URL(value);

    return url.protocol === "https:" && (url.hostname === "smartthings.com" || url.hostname.endsWith(".smartthings.com"));
  } catch {
    return false;
  }
}

/** Opens the confirmation link, which tells SmartThings the target URL is ours. */
export async function confirmTarget(confirmationUrl: string): Promise<boolean> {
  if (!isSmartThingsUrl(confirmationUrl)) return false;

  try {
    const response = await fetch(confirmationUrl, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual", cache: "no-store" });

    return response.ok;
  } catch {
    return false;
  }
}

// --- Signature check ------------------------------------------------------------

/** A key id is a path on key.smartthings.com, like "/pl/useast2/1a-2b…". */
const KEY_ID_PATTERN = /^(\/[A-Za-z0-9._-]+)+$/;
const KEY_TTL_MS = 3 * 60 * 60_000;

/** Samsung's clock and ours may differ a little; older requests are refused as replays. */
const MAX_SKEW_MS = 5 * 60_000;

declare global {
  // On globalThis so every route bundle shares the fetched keys.
  var __laundryWebhookKeys: Map<string, { key: Promise<string | null>; until: number }> | undefined;
}

const keyCache = (globalThis.__laundryWebhookKeys ??= new Map());

/** The PEM public key for a key id, from key.smartthings.com, cached a few hours. Null when it can't be fetched. */
function publicKey(keyId: string, fetchKey: (url: string) => Promise<string | null>): Promise<string | null> {
  const now = Date.now();
  const cached = keyCache.get(keyId);

  if (cached && cached.until > now) return cached.key;

  if (keyCache.size > 20) keyCache.clear();

  const key = fetchKey(`${KEY_HOST}${keyId}`).then((pem) => {
    if (!pem) return null;

    try {
      return pem.includes("CERTIFICATE")
        ? new X509Certificate(pem).publicKey.export({ type: "spki", format: "pem" }).toString()
        : createPublicKey(pem).export({ type: "spki", format: "pem" }).toString();
    } catch {
      return null;
    }
  });

  keyCache.set(keyId, { key, until: now + KEY_TTL_MS });

  return key;
}

async function fetchPem(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual", cache: "no-store" });

    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

/** `keyId="…",signature="…"` → a map. */
function signatureParams(header: string): Map<string, string> {
  const params = new Map<string, string>();

  for (const match of header.replace(/^Signature\s+/i, "").matchAll(/([a-zA-Z]+)="([^"]*)"/g)) {
    if (match[1] !== undefined && match[2] !== undefined) params.set(match[1], match[2]);
  }

  return params;
}

/**
 * Checks a webhook request's HTTP signature (draft-cavage, rsa-sha256) against
 * SmartThings' published key, and that its Digest matches the body. Anyone can
 * POST to the webhook URL; only Samsung can sign.
 */
export async function verifyWebhook(
  request: Request,
  body: string,
  { now = Date.now(), fetchKey = fetchPem }: { now?: number; fetchKey?: (url: string) => Promise<string | null> } = {},
): Promise<boolean> {
  const params = signatureParams(request.headers.get("authorization") ?? "");
  const keyId = params.get("keyId");
  const signature = params.get("signature");
  const algorithm = params.get("algorithm") ?? "rsa-sha256";
  const signed = (params.get("headers") ?? "date").toLowerCase().split(" ").filter(Boolean);

  if (!keyId || !signature || !KEY_ID_PATTERN.test(keyId) || keyId.includes("..")) return false;

  if (algorithm !== "rsa-sha256" && algorithm !== "hs2019") return false;

  // The body and the time must be covered by the signature.
  if (!signed.includes("digest") || !signed.includes("date")) return false;

  const digest = request.headers.get("digest") ?? "";
  const expected = `SHA-256=${createHash("sha256").update(body).digest("base64")}`;

  if (digest !== expected) return false;

  const date = Date.parse(request.headers.get("date") ?? "");

  if (Number.isNaN(date) || Math.abs(now - date) > MAX_SKEW_MS) return false;

  const url = new URL(request.url);
  const lines: string[] = [];

  for (const name of signed) {
    if (name === "(request-target)") {
      lines.push(`(request-target): ${request.method.toLowerCase()} ${url.pathname}${url.search}`);
      continue;
    }

    const value = request.headers.get(name);

    if (value === null) return false;

    lines.push(`${name}: ${value}`);
  }

  const key = await publicKey(keyId, fetchKey);

  if (!key) return false;

  try {
    return verify("sha256", Buffer.from(lines.join("\n")), key, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}

/** Test helper. */
export function clearWebhookKeys() {
  keyCache.clear();
}
