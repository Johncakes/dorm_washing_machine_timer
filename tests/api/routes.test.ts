import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as login } from "@/app/api/admin/login/route";
import { GET as devices, PATCH as relabel, PUT as saveDevices } from "@/app/api/admin/devices/route";
import { GET as status } from "@/app/api/admin/status/route";
import { POST as logout } from "@/app/api/admin/logout/route";
import { GET as adminSession } from "@/app/api/admin/session/route";
import { POST as connectToken } from "@/app/api/admin/token/route";
import { GET as history } from "@/app/api/laundry/history/route";
import { GET as live } from "@/app/api/laundry/live/route";
import { openDatabase } from "@/lib/server/db";
import { resetThrottle } from "@/lib/server/admin";
import { clearHealthCache } from "@/lib/server/health-cache";
import { adoptToken, pollOnce, resetPoller, startPoller, usePollerDatabase } from "@/lib/server/poller";
import {
  DEVICE_ID,
  ORIGIN,
  SESSION_KEY,
  SESSION_MACHINES,
  TOKEN,
  apiRequest,
  cookiePair,
  healthySamsung,
  mockSamsung,
  noSamsung,
} from "../helpers";

const ADMIN = { user: "admin", password: "correct horse battery" };

const signIn = async (base = ORIGIN) => {
  const response = await login(apiRequest("admin/login", { method: "POST", body: ADMIN, base, origin: base }));

  expect(response.status).toBe(200);

  return response;
};

const adminCookie = async () => cookiePair((await signIn()).headers.get("set-cookie"));

/** `healthySamsung` for reads, answering a device rename (`PUT /devices/{id}`) with `status`. */
const samsungAnsweringPut = (status: number) => {
  const reads = healthySamsung().getMockImplementation()!;

  return mockSamsung((url, init) => (init.method === "PUT" ? new Response("{}", { status }) : reads(url, init)));
};

beforeEach(() => {
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  vi.stubEnv("LAUNDRY_ADMIN_USER", ADMIN.user);
  vi.stubEnv("LAUNDRY_ADMIN_PASSWORD", ADMIN.password);
  clearHealthCache();
  resetThrottle();
  resetPoller();
  usePollerDatabase(openDatabase(":memory:"));
});

describe("request guard", () => {
  it("rejects foreign hosts, cross-origin and non-JSON mutations before doing anything", async () => {
    const fetch = noSamsung();

    expect((await live(apiRequest("laundry/live", { base: "http://evil.test" }))).status).toBe(403);
    expect((await login(apiRequest("admin/login", { method: "POST", body: ADMIN, origin: "http://evil.test" }))).status).toBe(403);

    const noJson = new Request(`${ORIGIN}/api/admin/login`, {
      method: "POST",
      headers: { host: "localhost:3000", origin: ORIGIN, "content-type": "text/plain" },
      body: JSON.stringify(ADMIN),
    });

    expect((await login(noJson)).status).toBe(415);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("accepts hosts listed in LAUNDRY_ALLOWED_HOSTS behind an HTTPS proxy", async () => {
    const host = "my-pc.example.ts.net";

    const proxied = (origin: string) =>
      new Request("http://localhost:3000/api/admin/login", {
        method: "POST",
        headers: { host, origin, "x-forwarded-proto": "https", "content-type": "application/json" },
        body: JSON.stringify(ADMIN),
      });

    expect((await live(apiRequest("laundry/live", { base: `http://${host}` }))).status).toBe(403);

    vi.stubEnv("LAUNDRY_ALLOWED_HOSTS", ` ${host.toUpperCase()} , other.example `);
    expect((await live(apiRequest("laundry/live", { base: `http://${host}` }))).status).toBe(200);

    const ok = await login(proxied(`https://${host}`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toMatch(/^__Host-laundry-admin=.+; Path=\/; HttpOnly; Secure; SameSite=Strict/);

    // The proxy's scheme still has to match the browser's Origin.
    expect((await login(proxied(`http://${host}`))).status).toBe(403);
  });

  it("reports SERVER_SETUP for an invalid session key", async () => {
    vi.stubEnv("LAUNDRY_SESSION_KEY", "not-a-key");
    const response = await live(apiRequest("laundry/live"));

    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("SERVER_SETUP");
  });
});

describe("live reading", () => {
  it("is Offline with no machines until the poller has a fresh reading", async () => {
    noSamsung();
    const body = await (await live(apiRequest("laundry/live"))).json();

    expect(body).toMatchObject({ live: false, machines: [], tokenExpiresBy: null });
  });

  it("serves the poller's reading to anyone, without asking Samsung", async () => {
    vi.useFakeTimers();

    try {
      healthySamsung();
      await startPoller(":memory:");
      await adoptToken(TOKEN, SESSION_MACHINES, []);
      await pollOnce();

      const fetch = noSamsung();
      const body = await (await live(apiRequest("laundry/live"))).json();

      expect(body).toMatchObject({ live: true, machines: [{ kind: "washer", id: 1, status: "running", remaining: 100 }] });
      expect(Date.parse(body.tokenExpiresBy) - Date.now()).toBeGreaterThan(23 * 3600_000);
      expect(fetch).not.toHaveBeenCalled();

      // Two missed polls later, it is Offline rather than stale.
      vi.setSystemTime(Date.now() + 25_000);
      expect(await (await live(apiRequest("laundry/live"))).json()).toMatchObject({ live: false, machines: [] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("admin sign-in", () => {
  it("issues an encrypted HttpOnly cookie and signs out", async () => {
    const response = await signIn();
    const setCookie = response.headers.get("set-cookie")!;

    expect(setCookie).toMatch(/^laundry-admin=.+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200$/);
    expect(setCookie).not.toContain(ADMIN.password);

    const cookie = cookiePair(setCookie);
    expect(await (await adminSession(apiRequest("admin/session", { cookie }))).json()).toEqual({ admin: true });
    expect(await (await adminSession(apiRequest("admin/session"))).json()).toEqual({ admin: false });

    const out = await logout(apiRequest("admin/logout", { method: "POST", body: {}, cookie }));
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("rejects a wrong password and locks after five tries", async () => {
    const wrong = () => login(apiRequest("admin/login", { method: "POST", body: { ...ADMIN, password: "nope" } }));
    const first = await wrong();

    expect(first.status).toBe(401);
    expect((await first.json()).code).toBe("BAD_LOGIN");

    for (let i = 0; i < 4; i++) await wrong();

    // Even the right password is refused while locked.
    const locked = await login(apiRequest("admin/login", { method: "POST", body: ADMIN }));
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("locks only the client that kept guessing", async () => {
    const wrongFrom = (client: string) =>
      login(apiRequest("admin/login", { method: "POST", body: { ...ADMIN, password: "nope" }, forwardedFor: client }));

    for (let i = 0; i < 5; i++) await wrongFrom("203.0.113.7");

    expect((await login(apiRequest("admin/login", { method: "POST", body: ADMIN, forwardedFor: "203.0.113.7" }))).status).toBe(429);
    expect((await login(apiRequest("admin/login", { method: "POST", body: ADMIN, forwardedFor: "198.51.100.2" }))).status).toBe(200);
  });

  it("locks everyone after many failures spread over many clients", async () => {
    for (let i = 0; i < 50; i++)
      await login(apiRequest("admin/login", { method: "POST", body: { ...ADMIN, password: "nope" }, forwardedFor: `203.0.113.${i}` }));

    expect((await login(apiRequest("admin/login", { method: "POST", body: ADMIN, forwardedFor: "198.51.100.2" }))).status).toBe(429);
  });

  it("refuses sign-in when no admin account is configured", async () => {
    vi.stubEnv("LAUNDRY_ADMIN_PASSWORD", "");
    const response = await login(apiRequest("admin/login", { method: "POST", body: ADMIN }));

    expect(response.status).toBe(503);
  });

  it("stops accepting a cookie once the admin account changes", async () => {
    const cookie = await adminCookie();
    vi.stubEnv("LAUNDRY_ADMIN_USER", "someone-else");

    expect(await (await adminSession(apiRequest("admin/session", { cookie }))).json()).toEqual({ admin: false });
  });
});

describe("admin token and status", () => {
  it("requires an admin for the token and the status", async () => {
    const fetch = noSamsung();

    expect((await connectToken(apiRequest("admin/token", { method: "POST", body: { token: TOKEN } }))).status).toBe(401);
    expect((await status(apiRequest("admin/status"))).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("hands a working token to the poller and never echoes it", async () => {
    const cookie = await adminCookie();
    healthySamsung();

    const response = await connectToken(apiRequest("admin/token", { method: "POST", body: { token: `Bearer ${TOKEN}` }, cookie }));
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text)).toMatchObject({ polling: true, machineCount: 1 });

    const body = await (await status(apiRequest("admin/status", { cookie }))).json();
    expect(body).toMatchObject({ polling: true, logging: true, machineCount: 1 });
  });

  it("rejects a malformed token and maps Samsung errors", async () => {
    const cookie = await adminCookie();
    noSamsung();
    expect((await connectToken(apiRequest("admin/token", { method: "POST", body: { token: "bad" }, cookie }))).status).toBe(400);

    mockSamsung(() => new Response("expired", { status: 401 }));
    const expired = await connectToken(apiRequest("admin/token", { method: "POST", body: { token: TOKEN }, cookie }));
    expect(expired.status).toBe(401);
    expect((await expired.json()).code).toBe("TOKEN_EXPIRED");

    mockSamsung(() => new Response("", { status: 429, headers: { "x-ratelimit-reset": "45" } }));
    const limited = await connectToken(apiRequest("admin/token", { method: "POST", body: { token: TOKEN }, cookie }));
    expect(limited.status).toBe(429);
    expect((await limited.json()).retryAfter).toBe(45);
    expect(limited.headers.get("retry-after")).toBe("45");
  });
});

describe("admin devices", () => {
  it("requires an admin", async () => {
    expect((await devices(apiRequest("admin/devices"))).status).toBe(401);
    expect((await saveDevices(apiRequest("admin/devices", { method: "PUT", body: { slots: [] } }))).status).toBe(401);
  });

  it("links a new token's machines, then shows removals and maintenance on the dashboard, numbered by position", async () => {
    const cookie = await adminCookie();
    healthySamsung();

    await connectToken(apiRequest("admin/token", { method: "POST", body: { token: TOKEN }, cookie }));

    const before = await (await devices(apiRequest("admin/devices", { cookie }))).json();
    expect(before.smartThings).toEqual([{ kind: "washer", deviceId: DEVICE_ID, label: "device", accounts: ["계정 1"] }]);
    expect(before.slots).toContainEqual(expect.objectContaining({ kind: "washer", id: 1, deviceId: DEVICE_ID }));

    const slots = before.slots
      .filter((slot: { area: string; kind: string; id: number }) => slot.area === "다산" && !(slot.kind === "washer" && slot.id === 2))
      .map((slot: { kind: string; id: number }) => (slot.kind === "washer" && slot.id === 1 ? { ...slot, maintenance: true } : slot));

    const saved = await saveDevices(apiRequest("admin/devices", { method: "PUT", body: { slots }, cookie }));

    expect(saved.status).toBe(200);

    const board = await (await live(apiRequest("laundry/live"))).json();
    expect(board.layout).toHaveLength(9);
    expect(board.layout[0]).not.toHaveProperty("deviceId");
    expect(board.layout).toContainEqual({ id: 1, area: "다산", kind: "washer", name: "1", maintenance: true });
    // Washer 2 was removed, so the machine below it is now number 2.
    expect(board.layout).toContainEqual({ id: 3, area: "다산", kind: "washer", name: "2", maintenance: false });
  });

  it("fetches SmartThings names once for a token stored without them", async () => {
    const cookie = await adminCookie();
    const fetch = healthySamsung();

    await adoptToken(TOKEN, SESSION_MACHINES, []);

    const first = await (await devices(apiRequest("admin/devices", { cookie }))).json();

    expect(first.smartThings).toEqual([{ kind: "washer", deviceId: DEVICE_ID, label: "device", accounts: ["계정 1"] }]);

    const listCalls = () => fetch.mock.calls.filter(([url]) => String(url) === "https://api.smartthings.com/v1/devices").length;
    const calls = listCalls();

    await devices(apiRequest("admin/devices", { cookie }));
    expect(listCalls()).toBe(calls);
  });

  it("renames a machine in SmartThings and keeps the new name", async () => {
    const cookie = await adminCookie();
    healthySamsung();

    await connectToken(apiRequest("admin/token", { method: "POST", body: { token: TOKEN }, cookie }));

    const fetch = samsungAnsweringPut(200);

    const response = await relabel(
      apiRequest("admin/devices", { method: "PATCH", body: { deviceId: DEVICE_ID, label: "  율곡 건조기 1  " }, cookie }),
    );

    expect(response.status).toBe(200);
    expect((await response.json()).smartThings).toEqual([
      { kind: "washer", deviceId: DEVICE_ID, label: "율곡 건조기 1", accounts: ["계정 1"] },
    ]);

    const put = fetch.mock.calls.find(([, init]) => init?.method === "PUT");

    expect(put).toBeDefined();
    expect(String(put?.[0])).toBe(`https://api.smartthings.com/v1/devices/${DEVICE_ID}`);
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ label: "율곡 건조기 1" });
    expect(new Headers(put?.[1]?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("says when no token may rename, and rejects bad requests", async () => {
    const cookie = await adminCookie();
    healthySamsung();

    expect((await relabel(apiRequest("admin/devices", { method: "PATCH", body: { deviceId: DEVICE_ID, label: "x" } }))).status).toBe(401);

    await connectToken(apiRequest("admin/token", { method: "POST", body: { token: TOKEN }, cookie }));

    samsungAnsweringPut(403);

    const refused = await relabel(
      apiRequest("admin/devices", { method: "PATCH", body: { deviceId: DEVICE_ID, label: "새 이름" }, cookie }),
    );

    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe("NO_WRITE_PERMISSION");

    const bad = await relabel(apiRequest("admin/devices", { method: "PATCH", body: { deviceId: "../x", label: "새 이름" }, cookie }));
    expect(bad.status).toBe(400);

    const empty = await relabel(apiRequest("admin/devices", { method: "PATCH", body: { deviceId: DEVICE_ID, label: "   " }, cookie }));
    expect(empty.status).toBe(400);

    const unknown = await relabel(
      apiRequest("admin/devices", {
        method: "PATCH",
        body: { deviceId: "11111111-1111-4111-8111-111111111111", label: "새 이름" },
        cookie,
      }),
    );

    expect(unknown.status).toBe(404);
    expect((await unknown.json()).code).toBe("NOT_LISTED");
  });

  it("rejects names that don't fit", async () => {
    const cookie = await adminCookie();
    const slots = [{ id: null, area: "다산", kind: "washer", name: "much too long", maintenance: false, deviceId: null }];
    const response = await saveDevices(apiRequest("admin/devices", { method: "PUT", body: { slots }, cookie }));

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("BAD_DEVICES");
  });
});

describe("device health", () => {
  it("is checked at most once a minute while status keeps refreshing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });

    try {
      await adoptToken(TOKEN, SESSION_MACHINES, []);
      const fetch = healthySamsung();
      const healthCalls = () => fetch.mock.calls.filter(([url]) => String(url).endsWith("/health")).length;

      await pollOnce();
      vi.advanceTimersByTime(10_000);
      await pollOnce();
      expect(healthCalls()).toBe(1);

      vi.advanceTimersByTime(60_000);
      await pollOnce();
      expect(healthCalls()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("machine history", () => {
  it("returns one machine's recent uses to anyone and rejects unknown machines", async () => {
    const fetch = noSamsung();
    const ok = await history(apiRequest("laundry/history?kind=washer&id=3"));

    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ cycles: [] });
    expect((await history(apiRequest("laundry/history?kind=toaster&id=3"))).status).toBe(404);
    expect((await history(apiRequest("laundry/history?kind=washer&id=100"))).status).toBe(404);
    expect((await history(apiRequest("laundry/history?kind=washer"))).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("machine history cache", () => {
  it("answers again from the log once something new is logged", async () => {
    healthySamsung();
    await startPoller(":memory:");
    await adoptToken(TOKEN, SESSION_MACHINES, []);
    await pollOnce();

    const first = await (await history(apiRequest("laundry/history?kind=washer&id=1"))).json();
    const again = await (await history(apiRequest("laundry/history?kind=washer&id=1"))).json();

    expect(again).toEqual(first);
    expect(first.cycles).toHaveLength(1);

    // The machine finishes: the next answer must include that, not the cached one.
    healthySamsung({
      components: {
        main: {
          "samsungce.washerOperatingState": {
            operatingState: { value: "ready" },
            remainingTime: { value: 0 },
            washerJobPhase: { value: "finish" },
          },
        },
      },
    });
    await pollOnce(Date.now() + 60_000);

    const after = await (await history(apiRequest("laundry/history?kind=washer&id=1"))).json();

    expect(after.cycles[0].outcome).not.toBe(first.cycles[0].outcome);
  });
});

describe("disconnected machines", () => {
  it("shows a machine the log read before, but the token no longer lists, as disconnected with its history", async () => {
    vi.useFakeTimers();

    try {
      const db = openDatabase(":memory:");
      const OLD_DEVICE = "11111111-2222-4333-8444-555555555555";
      db.prepare("INSERT INTO machines (device_id, kind, number, first_seen, last_seen) VALUES (?, 'washer', 3, ?, ?)").run(
        OLD_DEVICE,
        "2026-11-27T01:00:00Z",
        "2026-11-27T09:00:00Z",
      );

      // A use of washer 3, recorded while it was still connected.
      const change = db.prepare(
        "INSERT INTO attribute_changes (device_id, component, capability, attribute, value, samsung_at, observed_at) VALUES (?, 'main', 'samsungce.washerOperatingState', 'operatingState', ?, ?, ?)",
      );

      change.run(OLD_DEVICE, '"ready"', null, "2026-11-27T07:00:00Z");
      change.run(OLD_DEVICE, '"running"', null, "2026-11-27T07:10:00Z");
      change.run(OLD_DEVICE, '"ready"', null, "2026-11-27T08:20:00Z");

      resetPoller();
      vi.setSystemTime(new Date("2026-11-28T10:00:00Z"));
      healthySamsung();
      await startPoller(":memory:");
      usePollerDatabase(db);
      await adoptToken(TOKEN, SESSION_MACHINES, []);
      await pollOnce();

      const body = await (await live(apiRequest("laundry/live"))).json();

      expect(body.machines).toContainEqual(expect.objectContaining({ kind: "washer", id: 1, status: "running" }));
      expect(body.machines).toContainEqual(
        expect.objectContaining({ kind: "washer", id: 3, status: "disconnected", updatedAt: "2026-11-27T09:00:00Z" }),
      );

      const old = await (await history(apiRequest("laundry/history?kind=washer&id=3"))).json();
      expect(old.cycles).toMatchObject([{ kind: "washer", id: 3, startedAt: "2026-11-27T07:10:00Z", outcome: "stopped" }]);

      // The other area's third washer has its own id and no history.
      expect(await (await history(apiRequest("laundry/history?kind=washer&id=8"))).json()).toEqual({ cycles: [] });
    } finally {
      vi.useRealTimers();
    }
  });
});
