// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLiveBoard } from "@/hooks/useLiveBoard";
import { usePushAlerts } from "@/hooks/usePushAlerts";
import { defaultLayout } from "@/lib/laundry/machines";
import { POLL_INTERVAL_MS, type ApiError, type LiveResponse } from "@/lib/laundry/types";

const LAYOUT = defaultLayout().slice(0, 2);
const LIVE = { live: true, layout: LAYOUT, machines: [], tokenExpiresBy: null, pollIntervalMs: POLL_INTERVAL_MS };

const jsonResponse = (status: number, body: LiveResponse | ApiError) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Renders `hook` inside a fresh query client that never retries, as the app's provider would. */
function renderWithClient<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);

  return { client, ...renderHook(hook, { wrapper }) };
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  window.dispatchEvent(new Event("visibilitychange"));
}

let fetch: ReturnType<typeof vi.fn<() => Promise<Response>>>;

beforeEach(() => {
  fetch = vi.fn(async () => jsonResponse(200, LIVE));
  vi.stubGlobal("fetch", fetch);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setHidden(false);
});

describe("useLiveBoard", () => {
  it("is loading until the first reading, then shows it", async () => {
    const { result } = renderWithClient(useLiveBoard);

    expect(result.current).toMatchObject({ loading: true, live: false, machines: [] });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ live: true, layout: LAYOUT, tokenExpiresBy: null });
  });

  it("shows a failed request as Offline with no readings, keeping the machine list", async () => {
    const { result, client } = renderWithClient(useLiveBoard);

    await waitFor(() => expect(result.current.live).toBe(true));

    fetch.mockImplementation(async () => jsonResponse(500, { code: "UPSTREAM_UNAVAILABLE", message: "boom" }));
    await act(() => client.refetchQueries());

    await waitFor(() =>
      expect(result.current).toEqual({ live: false, layout: LAYOUT, machines: [], tokenExpiresBy: null, loading: false }),
    );
  });

  it("polls every interval while visible, and pauses while hidden", async () => {
    vi.useFakeTimers();
    renderWithClient(useLiveBoard);

    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fetch).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));
    expect(fetch).toHaveBeenCalledTimes(2);

    act(() => setHidden(true));
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3));
    expect(fetch).toHaveBeenCalledTimes(2);

    // Coming back reads again right away.
    act(() => setHidden(false));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe("usePushAlerts", () => {
  it("asks the server nothing in a browser without push", async () => {
    const { result } = renderWithClient(usePushAlerts);

    await act(() => Promise.resolve());

    expect(result.current).toMatchObject({ support: "unsupported", busy: false, error: null });
    expect(result.current.waiting.size).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });
});
