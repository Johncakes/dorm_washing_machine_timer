import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import type { PushSubscriptionJson } from "@/lib/laundry/types";
import {
  LiveWatch,
  MAX_ADMIN_BROWSERS,
  OFFLINE_ALERT_AFTER_MS,
  REFRESH_ALERT_AFTER_MS,
  addAdminBrowser,
  alertAdmin,
  isAdminBrowser,
  offlinePayload,
  removeAdminBrowser,
} from "@/lib/server/alerts";
import { openDatabase } from "@/lib/server/db";
import { clearHealthCache } from "@/lib/server/health-cache";
import { adoptToken, pollOnce, resetPoller, usePollerDatabase, usePushSender } from "@/lib/server/poller";
import type { PushSender } from "@/lib/server/push";
import { SESSION_KEY, SESSION_MACHINES, TOKEN, healthySamsung, mockSamsung } from "../helpers";

const browser = (n: number): PushSubscriptionJson => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/admin-${n}`,
  keys: { p256dh: `p256dh-${n}`, auth: `auth-${n}` },
});

function fakeSender(status = 201) {
  const sent: { endpoint: string; payload: { title: string; body: string } }[] = [];

  const send: PushSender = async (sub, payload) => {
    sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });

    return status;
  };

  return { sent, send };
}

let db: DatabaseSync;

beforeEach(() => {
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  clearHealthCache();
  resetPoller();
  db = openDatabase(":memory:");
  usePollerDatabase(db);
});

afterEach(() => resetPoller());

describe("admin browsers", () => {
  it("turns on, off, and keeps only the newest few", () => {
    addAdminBrowser(db, browser(1), "2026-12-21T00:00:00.000Z");
    expect(isAdminBrowser(db, browser(1).endpoint)).toBe(true);

    removeAdminBrowser(db, browser(1).endpoint);
    expect(isAdminBrowser(db, browser(1).endpoint)).toBe(false);

    for (let n = 0; n <= MAX_ADMIN_BROWSERS; n++) addAdminBrowser(db, browser(n), new Date(Date.UTC(2026, 11, 21, 0, n)).toISOString());

    expect(isAdminBrowser(db, browser(0).endpoint)).toBe(false);
    expect(isAdminBrowser(db, browser(MAX_ADMIN_BROWSERS).endpoint)).toBe(true);
  });

  it("sends to every browser and drops the ones that are gone", async () => {
    addAdminBrowser(db, browser(1), "2026-12-21T00:00:00.000Z");

    const { sent, send } = fakeSender(410);

    expect(await alertAdmin(db, offlinePayload("upstream_error"), send)).toBe(0);
    expect(sent[0]?.payload).toMatchObject({ title: "대시보드 Offline", body: "SmartThings가 응답하지 않아요." });
    expect(isAdminBrowser(db, browser(1).endpoint)).toBe(false);
  });

  it("leaves the body empty for an unknown reason", () => {
    expect(offlinePayload("server_stopped").body).toBe("");
    expect(offlinePayload(null).body).toBe("");
  });
});

describe("LiveWatch", () => {
  it("alerts once after a minute Offline, and once when Live again", () => {
    const watch = new LiveWatch();

    expect(watch.observe(true, 0)).toBeNull();
    expect(watch.observe(false, 1_000)).toBeNull();
    expect(watch.observe(false, 1_000 + OFFLINE_ALERT_AFTER_MS - 1)).toBeNull();
    expect(watch.observe(false, 1_000 + OFFLINE_ALERT_AFTER_MS)).toBe("offline");
    expect(watch.observe(false, 1_000 + 2 * OFFLINE_ALERT_AFTER_MS)).toBeNull();
    expect(watch.observe(true, 1_000 + 3 * OFFLINE_ALERT_AFTER_MS)).toBe("live");
    expect(watch.observe(true, 1_000 + 4 * OFFLINE_ALERT_AFTER_MS)).toBeNull();
  });

  it("stays quiet about a short blip", () => {
    const watch = new LiveWatch();

    expect(watch.observe(false, 0)).toBeNull();
    expect(watch.observe(true, 20_000)).toBeNull();
    expect(watch.observe(false, 30_000)).toBeNull();
    expect(watch.observe(false, 30_000 + OFFLINE_ALERT_AFTER_MS - 1)).toBeNull();
  });
});

describe("poller", () => {
  const INSTALLED_APP_ID = "11111111-2222-3333-4444-555555555555";

  function useAdminBrowser() {
    const sender = fakeSender();

    usePushSender(sender.send);
    addAdminBrowser(db, browser(1), new Date().toISOString());

    return sender;
  }

  it("tells the admin when Samsung refuses a pasted token", async () => {
    const { sent } = useAdminBrowser();

    await adoptToken(TOKEN, SESSION_MACHINES, [], { name: "다산" });
    mockSamsung(() => new Response("", { status: 401 }));
    await pollOnce();

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.payload).toEqual(expect.objectContaining({ title: "SmartThings 토큰 만료", body: "다산: 새 토큰을 연결해 주세요." }));
  });

  it("warns once in the last hour of a pasted token", async () => {
    const { sent } = useAdminBrowser();
    const start = Date.now();

    await adoptToken(TOKEN, SESSION_MACHINES, [], { name: "다산" });
    healthySamsung();
    await pollOnce(start);
    expect(sent).toEqual([]);

    await pollOnce(start + 23.5 * 3_600_000);
    await pollOnce(start + 23.6 * 3_600_000);

    // Without the poller's timer the dashboard counts as Offline here, so that alert goes out too.
    const warnings = () => sent.filter((entry) => entry.payload.title === "SmartThings 토큰 곧 만료");

    await vi.waitFor(() => expect(warnings()).toHaveLength(1));
    expect(warnings()[0]?.payload.body).toMatch(/^다산: (29|30)분 뒤에 만료돼요\.$/);
  });

  describe("Samsung sign-in", () => {
    beforeEach(() => {
      vi.stubEnv("LAUNDRY_ST_CLIENT_ID", "client");
      vi.stubEnv("LAUNDRY_ST_CLIENT_SECRET", "secret");
    });

    const grant = () => ({ accessToken: TOKEN, refreshToken: "refresh", expiresAt: Date.now() + 60_000, installedAppId: INSTALLED_APP_ID });

    it("alerts once renewing has kept failing for a while", async () => {
      const { sent } = useAdminBrowser();
      const start = Date.now();

      await adoptToken(TOKEN, SESSION_MACHINES, [], { name: "삼성", grant: grant() });
      mockSamsung(() => new Response("", { status: 503 }));

      await pollOnce(start);
      await pollOnce(start + REFRESH_ALERT_AFTER_MS - 1);
      expect(sent.filter((entry) => entry.payload.title.startsWith("Samsung"))).toEqual([]);

      await pollOnce(start + REFRESH_ALERT_AFTER_MS);
      await pollOnce(start + REFRESH_ALERT_AFTER_MS + 10_000);

      await vi.waitFor(() => expect(sent.filter((entry) => entry.payload.title.startsWith("Samsung"))).toHaveLength(1));
      expect(sent.find((entry) => entry.payload.title.startsWith("Samsung"))?.payload.body).toBe("삼성: 갱신이 계속 실패하고 있어요.");
    });

    it("asks to sign in again when Samsung refuses the renewal", async () => {
      const { sent } = useAdminBrowser();

      await adoptToken(TOKEN, SESSION_MACHINES, [], { name: "삼성", grant: grant() });
      mockSamsung(() => new Response("", { status: 400 }));
      await pollOnce();

      await vi.waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]?.payload).toEqual(expect.objectContaining({ title: "Samsung 로그인 갱신 실패", body: "삼성: 다시 로그인해 주세요." }));
    });
  });
});
