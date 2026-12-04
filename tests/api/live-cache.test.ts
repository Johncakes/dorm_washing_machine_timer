import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as live } from "@/app/api/laundry/live/route";
import { laundryApi } from "@/lib/laundry/api-client";
import { LiveResponseSchema } from "@/lib/laundry/schemas";
import { openDatabase } from "@/lib/server/db";
import {
  adminLayout,
  adoptToken,
  pollOnce,
  removeAccount,
  replaceLayout,
  resetPoller,
  startPoller,
  usePollerDatabase,
} from "@/lib/server/poller";
import { SESSION_KEY, SESSION_MACHINES, TOKEN, apiRequest, healthySamsung, mockSamsung, runningWasher } from "../helpers";
import type { RawWasherStatus } from "../helpers";

const get = (ifNoneMatch?: string) => {
  const request = apiRequest("laundry/live");

  if (ifNoneMatch !== undefined) request.headers.set("if-none-match", ifNoneMatch);

  return live(request);
};

/** The ETag of the current live response. */
const currentTag = async () => (await get()).headers.get("etag")!;

const pausedWasher: RawWasherStatus = {
  components: { main: { "samsungce.washerOperatingState": { operatingState: { value: "paused" }, remainingTime: { value: 100 } } } },
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-28T10:00:00Z"));
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  resetPoller();
  usePollerDatabase(openDatabase(":memory:"));
  healthySamsung();
  await startPoller(":memory:");
  await adoptToken(TOKEN, SESSION_MACHINES, []);
  await pollOnce();
});

afterEach(() => {
  resetPoller();
  vi.useRealTimers();
});

describe("live response validators", () => {
  it("carries a strong ETag and revalidating cache headers, and answers a repeat with an empty 304", async () => {
    const first = await get();
    const etag = first.headers.get("etag")!;

    expect(first.status).toBe(200);
    expect(etag).toMatch(/^"[\w-]+"$/);
    expect(first.headers.get("cache-control")).toBe("no-cache, private");
    expect(first.headers.get("x-content-type-options")).toBe("nosniff");
    expect(LiveResponseSchema.parse(await first.json()).live).toBe(true);

    const again = await get(etag);

    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(again.headers.get("etag")).toBe(etag);
    expect(again.headers.get("cache-control")).toBe("no-cache, private");
  });

  it("serves the same built body while nothing changes", async () => {
    const first = await (await get()).text();

    expect(await (await get()).text()).toBe(first);
  });

  it("keeps the ETag when only checkedAt changes", async () => {
    const etag = await currentTag();

    vi.setSystemTime(Date.now() + 10_000);
    await pollOnce();

    const response = await get(etag);

    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe(etag);
  });

  it("changes the ETag when a machine's status changes", async () => {
    const etag = await currentTag();

    vi.setSystemTime(Date.now() + 10_000);
    healthySamsung(pausedWasher);
    await pollOnce();

    const response = await get(etag);

    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).not.toBe(etag);
    expect((await response.json()).machines[0].status).toBe("paused");
  });

  it("changes the ETag when the remaining time changes", async () => {
    const etag = await currentTag();
    const sooner = structuredClone(runningWasher);

    sooner.components!.main!["samsungce.washerOperatingState"]!.remainingTime = { value: 90 };
    vi.setSystemTime(Date.now() + 10_000);
    healthySamsung(sooner);
    await pollOnce();

    expect((await get(etag)).status).toBe(200);
  });

  it("changes the ETag when the layout changes", async () => {
    const etag = await currentTag();

    replaceLayout(adminLayout().map((slot) => (slot.kind === "washer" && slot.id === 1 ? { ...slot, maintenance: true } : slot)));

    expect((await get(etag)).status).toBe(200);
    expect(await currentTag()).not.toBe(etag);
  });

  it("changes the ETag when the token goes away", async () => {
    const etag = await currentTag();

    expect(removeAccount(1)).toBe(true);

    const response = await get(etag);

    expect(response.status).toBe(200);
    expect((await response.json()).live).toBe(false);
  });

  it("stops serving live: true once the reading goes stale", async () => {
    const etag = await currentTag();

    mockSamsung(() => {
      throw new Error("down");
    });
    vi.setSystemTime(Date.now() + 25_000);

    const response = await get(etag);

    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).not.toBe(etag);
    expect(await response.json()).toMatchObject({ live: false, machines: [] });
  });

  it("matches weak, compressed, listed and wildcard If-None-Match values", async () => {
    const etag = await currentTag();
    const bare = etag.slice(0, -1);

    for (const header of [
      `W/${etag}`,
      `${bare}-zstd"`,
      `${bare}-gzip"`,
      `W/${bare}-gzip"`,
      `"other", ${etag}`,
      `"other" , W/${bare}-zstd"`,
      "*",
    ])
      expect((await get(header)).status, header).toBe(304);

    for (const header of ['"other"', `${bare}x"`, `${bare}-br"`, ""]) expect((await get(header)).status, header).toBe(200);
  });
});

describe("laundryApi.live", () => {
  const body = {
    live: true,
    layout: [],
    machines: [],
    tokenExpiresBy: null,
    pollIntervalMs: 10_000,
  };

  afterEach(() => vi.unstubAllGlobals());

  it("sends the remembered ETag and returns the very same object on a 304", async () => {
    const fetchSpy = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(body, { headers: { ETag: '"abc"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 304, headers: { ETag: '"abc"' } }));

    vi.stubGlobal("fetch", fetchSpy);

    const first = await laundryApi.live();
    const second = await laundryApi.live();

    expect(first.ok && second.ok && first.data === second.data).toBe(true);
    expect(new Headers(fetchSpy.mock.calls[0]![1]!.headers).get("if-none-match")).toBeNull();
    expect(new Headers(fetchSpy.mock.calls[1]![1]!.headers).get("if-none-match")).toBe('"abc"');
    expect(fetchSpy.mock.calls[1]![1]!.cache).toBe("no-store");
  });

  it("forgets the tag after an error and reports a 304 without a remembered body as a bad response", async () => {
    const fetchSpy = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: "UPSTREAM_UNAVAILABLE", message: "x" }, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
      .mockResolvedValueOnce(Response.json(body, { headers: { ETag: '"new"' } }));

    vi.stubGlobal("fetch", fetchSpy);

    expect((await laundryApi.live()).ok).toBe(false);
    expect(await laundryApi.live()).toMatchObject({ ok: false, error: { code: "BAD_RESPONSE" } });
    expect((await laundryApi.live()).ok).toBe(true);
    expect(new Headers(fetchSpy.mock.calls[1]![1]!.headers).get("if-none-match")).toBeNull();
  });
});
