/**
 * Browser-side client for the /api/laundry and /api/admin routes. Every response is parsed
 * against the shared schemas, and calls never throw: they return a result.
 */
import type { z } from "zod";
import {
  AdminDevicesResponseSchema,
  AdminSessionResponseSchema,
  ApiErrorSchema,
  LiveResponseSchema,
  MachineHistoryResponseSchema,
  PollerStatusSchema,
  PushConfigResponseSchema,
  PushStateResponseSchema,
} from "./schemas";
import type { AdminDevicesRequest, ApiError, LoginRequest, MachineKind, PushRequest, TokenRequest } from "./types";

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
  let response: Response;

  try {
    response = await fetch(`/api/${path}`, {
      cache: "no-store",
      credentials: "same-origin",
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }

  const json = await response.json().catch(() => null);

  if (!response.ok) {
    const error = ApiErrorSchema.safeParse(json);

    return { ok: false, error: error.success ? error.data : BAD_RESPONSE };
  }

  const body = schema.safeParse(json);

  return body.success ? { ok: true, data: body.data } : { ok: false, error: BAD_RESPONSE };
}

const postJson = (payload: LoginRequest | TokenRequest | PushRequest | Record<string, never>): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});

export const laundryApi = {
  live: () => request("laundry/live", LiveResponseSchema),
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
  connectToken: (token: string) => request("admin/token", PollerStatusSchema, postJson({ token })),
  status: () => request("admin/status", PollerStatusSchema),
  devices: () => request("admin/devices", AdminDevicesResponseSchema),
  saveDevices: (body: AdminDevicesRequest) =>
    request("admin/devices", AdminDevicesResponseSchema, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
};
