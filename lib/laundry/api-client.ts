/**
 * Browser-side client for the /api/laundry and /api/admin routes. Every response is parsed
 * against the shared schemas, and calls never throw: they return a result.
 */
import type { z } from "zod";
import {
  AdminDevicesResponseSchema,
  AdminPushStateResponseSchema,
  AdminSessionResponseSchema,
  ApiErrorSchema,
  LiveResponseSchema,
  MachineHistoryResponseSchema,
  PollerStatusSchema,
  PushConfigResponseSchema,
  PushStateResponseSchema,
} from "./schemas";
import type {
  AccountRemove,
  AccountRename,
  AdminDevicesRequest,
  AdminPushRequest,
  DeviceRelabel,
  ApiError,
  LiveResponse,
  LoginRequest,
  MachineKind,
  PushRequest,
  TokenRequest,
} from "./types";

const TIMEOUT_MS = 18_000;

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

const NETWORK_ERROR: ApiError = {
  code: "NETWORK",
  message: "서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.",
  retryAfter: 30,
};

const BAD_RESPONSE: ApiError = {
  code: "BAD_RESPONSE",
  message: "서버 응답을 읽지 못했어요. 서버가 실행 중인지 확인하고 페이지를 새로고침해 주세요.",
};

async function request<S extends z.ZodType>(path: string, schema: S, init: RequestInit = {}): Promise<ApiResult<z.infer<S>>> {
  const sent = await send(path, init);

  return sent.ok ? read(sent.response, schema) : sent;
}

type Sent = { ok: true; response: Response } | { ok: false; error: ApiError };

async function send(path: string, init: RequestInit): Promise<Sent> {
  try {
    const response = await fetch(`/api/${path}`, {
      cache: "no-store",
      credentials: "same-origin",
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    return { ok: true, response };
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}

/** Parses a response against `schema`; an error status or a body of the wrong shape comes back as an error. */
async function read<S extends z.ZodType>(response: Response, schema: S): Promise<ApiResult<z.infer<S>>> {
  const json = await response.json().catch(() => null);

  if (!response.ok) {
    const error = ApiErrorSchema.safeParse(json);

    return { ok: false, error: error.success ? error.data : BAD_RESPONSE };
  }

  const body = schema.safeParse(json);

  return body.success ? { ok: true, data: body.data } : { ok: false, error: BAD_RESPONSE };
}

type Payload =
  | LoginRequest
  | TokenRequest
  | AccountRename
  | AccountRemove
  | DeviceRelabel
  | PushRequest
  | AdminPushRequest
  | Record<string, never>;

const sendJson = (method: "POST" | "PATCH" | "DELETE", payload: Payload): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});

const postJson = (payload: Payload) => sendJson("POST", payload);

/** The last good live body and the ETag the server gave it. Per tab, which is all a 304 needs. */
let lastLive: { etag: string; data: LiveResponse } | null = null;

/**
 * Reads the live board, asking the server to answer 304 when nothing a resident sees has
 * changed. A 304 returns the remembered body itself, so TanStack Query's structural sharing
 * keeps the same reference and nothing re-renders. The remembered `checkedAt` stays
 * consistent with its `remaining`, which is all `finishTime` uses it with. The fetch still
 * says `no-store` so the browser's HTTP cache, unreliable in in-app browsers, stays out of it.
 */
async function live(): Promise<ApiResult<LiveResponse>> {
  const sent = await send("laundry/live", lastLive ? { headers: { "If-None-Match": lastLive.etag } } : {});

  if (!sent.ok) return sent;

  const { response } = sent;

  // A 304 with nothing remembered is a bad response. The next request carries no tag, so it recovers by itself.
  if (response.status === 304) return lastLive ? { ok: true, data: lastLive.data } : { ok: false, error: BAD_RESPONSE };

  const result = await read(response, LiveResponseSchema);
  const etag = response.headers.get("ETag");

  lastLive = result.ok && etag ? { etag, data: result.data } : null;

  return result;
}

export const laundryApi = {
  live,
  history: (kind: MachineKind, id: number) =>
    request(`laundry/history?${new URLSearchParams({ kind, id: String(id) })}`, MachineHistoryResponseSchema),
};

export const pushApi = {
  config: () => request("laundry/push", PushConfigResponseSchema),
  send: (body: PushRequest) => request("laundry/push", PushStateResponseSchema, postJson(body)),
};

export const adminApi = {
  session: () => request("admin/session", AdminSessionResponseSchema),
  login: (user: string, password: string) => request("admin/login", AdminSessionResponseSchema, postJson({ user, password })),
  logout: () => request("admin/logout", AdminSessionResponseSchema, postJson({})),
  /** Renews an account's token, or adds an account when `accountId` is left out. */
  connectToken: (body: TokenRequest) => request("admin/token", PollerStatusSchema, postJson(body)),
  renameAccount: (body: AccountRename) => request("admin/token", PollerStatusSchema, sendJson("PATCH", body)),
  removeAccount: (body: AccountRemove) => request("admin/token", PollerStatusSchema, sendJson("DELETE", body)),
  status: () => request("admin/status", PollerStatusSchema),
  push: (body: AdminPushRequest) => request("admin/push", AdminPushStateResponseSchema, postJson(body)),
  devices: () => request("admin/devices", AdminDevicesResponseSchema),
  /** Renames a machine in the SmartThings app. */
  relabelDevice: (body: DeviceRelabel) => request("admin/devices", AdminDevicesResponseSchema, sendJson("PATCH", body)),
  saveDevices: (body: AdminDevicesRequest) =>
    request("admin/devices", AdminDevicesResponseSchema, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
};
