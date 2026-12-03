import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { makeQueryClient } from "@/app/providers";
import {
  ADMIN_REFRESH_MS,
  ApiRequestError,
  adminStatusQuery,
  historyQuery,
  isNotAdmin,
  liveQuery,
  queryKeys,
  retryNetworkOnce,
  unwrap,
} from "@/lib/laundry/queries";
import { POLL_INTERVAL_MS, type ApiError, type LiveResponse } from "@/lib/laundry/types";

const NOT_ADMIN: ApiError = { code: "NOT_ADMIN", message: "관리자 로그인이 필요해요." };
const NETWORK: ApiError = { code: "NETWORK", message: "offline" };

const jsonResponse = (status: number, body: LiveResponse | ApiError) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("unwrap", () => {
  it("returns the data of a successful result", async () => {
    expect(await unwrap(Promise.resolve({ ok: true, data: 3 }))).toBe(3);
  });

  it("throws the API error of a failed one", async () => {
    const failure = unwrap(Promise.resolve({ ok: false, error: NOT_ADMIN }));

    await expect(failure).rejects.toBeInstanceOf(ApiRequestError);
    await expect(failure).rejects.toMatchObject({ message: NOT_ADMIN.message, apiError: NOT_ADMIN });
  });
});

describe("isNotAdmin and retryNetworkOnce", () => {
  it("tells a lost admin session from other failures", () => {
    expect(isNotAdmin(new ApiRequestError(NOT_ADMIN))).toBe(true);
    expect(isNotAdmin(new ApiRequestError(NETWORK))).toBe(false);
    expect(isNotAdmin(new Error("x"))).toBe(false);
    expect(isNotAdmin(null)).toBe(false);
  });

  it("retries once, only when the server couldn't be reached", () => {
    expect(retryNetworkOnce(0, new ApiRequestError(NETWORK))).toBe(true);
    expect(retryNetworkOnce(1, new ApiRequestError(NETWORK))).toBe(false);
    expect(retryNetworkOnce(0, new ApiRequestError(NOT_ADMIN))).toBe(false);
  });
});

describe("query options", () => {
  it("polls the live board every poll interval, right away when the tab comes back, without retrying", () => {
    expect(liveQuery()).toMatchObject({
      queryKey: queryKeys.live,
      refetchInterval: POLL_INTERVAL_MS,
      refetchOnWindowFocus: "always",
      retry: false,
    });
  });

  it("refreshes the admin status every 30 seconds", () => {
    expect(adminStatusQuery()).toMatchObject({ refetchInterval: ADMIN_REFRESH_MS, refetchOnWindowFocus: "always", retry: false });
  });

  it("keys a machine's history by its state, so a change of state fetches it again", () => {
    expect(historyQuery("washer", 2, "running").queryKey).not.toEqual(historyQuery("washer", 2, "finished").queryKey);
  });

  it("app defaults treat data as fresh for one poll interval", () => {
    expect(makeQueryClient().getDefaultOptions().queries).toMatchObject({ staleTime: POLL_INTERVAL_MS, refetchOnWindowFocus: true });
  });
});

describe("query functions", () => {
  it("fetch and validate through the API client", async () => {
    const body = { live: true, layout: [], machines: [], tokenExpiresBy: null, pollIntervalMs: POLL_INTERVAL_MS };
    const fetch = vi.fn(async () => jsonResponse(200, body));
    vi.stubGlobal("fetch", fetch);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    expect(await client.fetchQuery(liveQuery())).toEqual(body);
    expect(fetch).toHaveBeenCalledWith("/api/laundry/live", expect.objectContaining({ cache: "no-store" }));
  });

  it("reject with the server's error, so the query is in its error state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(403, NOT_ADMIN)),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await expect(client.fetchQuery(adminStatusQuery())).rejects.toMatchObject({ apiError: NOT_ADMIN });
    expect(client.getQueryState(queryKeys.adminStatus)?.status).toBe("error");
  });
});
