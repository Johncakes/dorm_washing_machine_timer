/**
 * TanStack Query layer over the API client: query keys, and query options whose functions
 * unwrap a result, throwing `ApiRequestError` where the client returned `ok: false`, so a
 * failed request shows up as the query's error.
 */
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { adminApi, laundryApi, pushApi, type ApiResult } from "./api-client";
import { POLL_INTERVAL_MS, type AdminSessionResponse, type ApiError, type MachineKind } from "./types";

/** A request the API client reported as failed; `apiError` is what the server (or client) said. */
export class ApiRequestError extends Error {
  readonly apiError: ApiError;

  constructor(apiError: ApiError) {
    super(apiError.message);
    this.name = "ApiRequestError";
    this.apiError = apiError;
  }
}

/** The data of a successful result; throws `ApiRequestError` for a failed one. */
export async function unwrap<T>(pending: Promise<ApiResult<T>>): Promise<T> {
  const result = await pending;

  if (!result.ok) throw new ApiRequestError(result.error);

  return result.data;
}

/** The admin session ended (or never started): the server answered NOT_ADMIN. */
export const isNotAdmin = (error: Error | null): boolean => error instanceof ApiRequestError && error.apiError.code === "NOT_ADMIN";

/** Retries once, and only when the server couldn't be reached; an answer from the server is final. */
export const retryNetworkOnce = (failureCount: number, error: Error): boolean =>
  failureCount < 1 && error instanceof ApiRequestError && error.apiError.code === "NETWORK";

export const queryKeys = {
  live: ["laundry", "live"] as const,
  /** One machine's uses; `status` is in the key so a change of state (say, it finishes) fetches them again. */
  history: (kind: MachineKind, id: number, status: string) => ["laundry", "history", kind, id, status] as const,
  pushConfig: ["push", "config"] as const,
  pushWaiting: ["push", "waiting"] as const,
  admin: ["admin"] as const,
  adminSession: ["admin", "session"] as const,
  adminStatus: ["admin", "status"] as const,
  adminDevices: ["admin", "devices"] as const,
  adminAlerts: ["admin", "alerts"] as const,
  adminErrors: ["admin", "errors"] as const,
};

/** Records whether this browser is signed in as admin. Signing out drops everything an admin saw. */
export function setAdminSession(client: QueryClient, admin: boolean): void {
  client.setQueryData<AdminSessionResponse>(queryKeys.adminSession, { admin });

  if (admin) return;

  client.removeQueries({ queryKey: queryKeys.adminStatus });
  client.removeQueries({ queryKey: queryKeys.adminDevices });
  client.removeQueries({ queryKey: queryKeys.adminAlerts });
  client.removeQueries({ queryKey: queryKeys.adminErrors });
}

/** How often the admin console refreshes the poller status while visible. */
export const ADMIN_REFRESH_MS = 30_000;

/**
 * The server poller's latest reading, every poll interval while the tab is visible and right away
 * when it comes back. No retry: the next poll is the retry, and a failure shows as Offline at once.
 */
export const liveQuery = () =>
  queryOptions({
    queryKey: queryKeys.live,
    queryFn: () => unwrap(laundryApi.live()),
    refetchInterval: POLL_INTERVAL_MS,
    refetchOnWindowFocus: "always",
    retry: false,
  });

/** A machine's recent uses, fetched each time its pop-up opens. */
export const historyQuery = (kind: MachineKind, id: number, status: string) =>
  queryOptions({
    queryKey: queryKeys.history(kind, id, status),
    queryFn: () => unwrap(laundryApi.history(kind, id)),
    staleTime: 0,
  });

/** The server's VAPID public key (null when push isn't set up), read again whenever the tab comes back. */
export const pushConfigQuery = () =>
  queryOptions({
    queryKey: queryKeys.pushConfig,
    queryFn: () => unwrap(pushApi.config()),
    refetchOnWindowFocus: "always",
  });

export const adminSessionQuery = () =>
  queryOptions({
    queryKey: queryKeys.adminSession,
    queryFn: () => unwrap(adminApi.session()),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

/** The poller status, every 30 seconds while the console is visible and right away when it comes back. */
export const adminStatusQuery = () =>
  queryOptions({
    queryKey: queryKeys.adminStatus,
    queryFn: () => unwrap(adminApi.status()),
    refetchInterval: ADMIN_REFRESH_MS,
    refetchOnWindowFocus: "always",
    retry: false,
  });

/** The error log, every 30 seconds while the page is visible and right away when it comes back. */
export const errorLogQuery = () =>
  queryOptions({
    queryKey: queryKeys.adminErrors,
    queryFn: () => unwrap(adminApi.errors()),
    refetchInterval: ADMIN_REFRESH_MS,
    refetchOnWindowFocus: "always",
    retry: false,
  });

/** The machine list being edited; not refetched on focus, since new data replaces the unsaved draft. */
export const adminDevicesQuery = () =>
  queryOptions({
    queryKey: queryKeys.adminDevices,
    queryFn: () => unwrap(adminApi.devices()),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
