import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import webpush from "web-push";
import type { LiveMachineState, PushSubscriptionJson } from "@/lib/laundry/types";
import { openDatabase } from "@/lib/server/db";
import { adoptToken, pollOnce, resetPoller, usePollerDatabase, usePushSender } from "@/lib/server/poller";
import {
  type PushSender,
  addSubscription,
  claimFinished,
  deliver,
  finishedPayload,
  increaseJobs,
  increasedPayload,
  isPushEndpoint,
  removeSubscription,
  vapidConfig,
  waitingMachines,
} from "@/lib/server/push";
import { clearHealthCache } from "@/lib/server/health-cache";
import { SESSION_KEY, SESSION_MACHINES, TOKEN, healthySamsung } from "../helpers";

const KEYS = webpush.generateVAPIDKeys();

const subscription = (n: number): PushSubscriptionJson => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`,
  keys: { p256dh: `p256dh-${n}`, auth: `auth-${n}` },
});

const reading = (id: number, status: LiveMachineState["status"], kind: LiveMachineState["kind"] = "washer") => ({ kind, id, status });

/** The running washer with `remaining` minutes left. */
const withRemaining = (remaining: number) => ({
  components: {
    main: {
      "samsungce.washerOperatingState": {
        operatingState: { value: "running" },
        remainingTime: { value: remaining, timestamp: "2026-11-28T12:35:00Z" },
        progress: { value: 32 },
        washerJobPhase: { value: "wash" },
      },
    },
  },
});

const readyWasher = { components: { main: { "samsungce.washerOperatingState": { operatingState: { value: "ready" } } } } };

/** Records what would have been sent; answers `status` for every push. */
function fakeSender(status = 201) {
  const sent: { endpoint: string; payload: unknown }[] = [];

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

describe("vapidConfig", () => {
  const env = (extra: Record<string, string>) => ({
    LAUNDRY_VAPID_PUBLIC_KEY: KEYS.publicKey,
    LAUNDRY_VAPID_PRIVATE_KEY: KEYS.privateKey,
    ...extra,
  });

  it("reads the keys and the contact", () => {
    expect(vapidConfig(env({ LAUNDRY_VAPID_SUBJECT: "mailto:admin@example.com" }))).toEqual({
      publicKey: KEYS.publicKey,
      privateKey: KEYS.privateKey,
      subject: "mailto:admin@example.com",
    });
  });

  it("falls back to the first allowed host as the contact", () => {
    expect(vapidConfig(env({ LAUNDRY_ALLOWED_HOSTS: "laundry.example.com, other.example" }))?.subject).toBe("https://laundry.example.com");
  });

  it("is off without a contact or with malformed keys", () => {
    expect(vapidConfig(env({}))).toBeNull();
    expect(vapidConfig(env({ LAUNDRY_VAPID_SUBJECT: "admin@example.com" }))).toBeNull();
    expect(vapidConfig(env({ LAUNDRY_VAPID_SUBJECT: "mailto:a@b.c", LAUNDRY_VAPID_PUBLIC_KEY: "short" }))).toBeNull();
    expect(vapidConfig(env({ LAUNDRY_VAPID_SUBJECT: "mailto:a@b.c", LAUNDRY_VAPID_PRIVATE_KEY: KEYS.publicKey }))).toBeNull();
  });
});

describe("isPushEndpoint", () => {
  it("accepts the browsers' push services over HTTPS only", () => {
    expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isPushEndpoint("https://web.push.apple.com/abc")).toBe(true);

    expect(isPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isPushEndpoint("https://evilfcm.googleapis.com.example/abc")).toBe(false);
    expect(isPushEndpoint("https://192.168.0.1/admin")).toBe(false);
    expect(isPushEndpoint("not a url")).toBe(false);
  });
});

describe("stored requests", () => {
  it("lists, renews and cancels one browser's machines", () => {
    addSubscription(db, subscription(1), { kind: "washer", id: 2 }, "2026-11-28T12:00:00.000Z");
    addSubscription(db, subscription(1), { kind: "dryer", id: 1 }, "2026-11-28T12:00:00.000Z");
    addSubscription(db, subscription(1), { kind: "washer", id: 2 }, "2026-11-28T12:05:00.000Z");
    addSubscription(db, subscription(2), { kind: "washer", id: 3 }, "2026-11-28T12:00:00.000Z");

    expect(waitingMachines(db, subscription(1).endpoint)).toEqual([
      { kind: "washer", id: 2 },
      { kind: "dryer", id: 1 },
    ]);

    removeSubscription(db, subscription(1).endpoint, { kind: "washer", id: 2 });
    expect(waitingMachines(db, subscription(1).endpoint)).toEqual([{ kind: "dryer", id: 1 }]);
  });

  it("claims requests only for machines that are ready, once", () => {
    addSubscription(db, subscription(1), { kind: "washer", id: 1 }, "2026-11-28T12:00:00.000Z");
    addSubscription(db, subscription(2), { kind: "washer", id: 1 }, "2026-11-28T12:00:00.000Z");
    addSubscription(db, subscription(3), { kind: "dryer", id: 1 }, "2026-11-28T12:00:00.000Z");

    const at = "2026-11-28T13:00:00.000Z";
    const readings = [reading(1, "ready"), reading(1, "running", "dryer")];

    const jobs = claimFinished(db, readings, at);

    expect(jobs.map((job) => job.subscription.endpoint).sort()).toEqual([subscription(1).endpoint, subscription(2).endpoint]);
    expect(jobs[0]?.machine).toEqual({ kind: "washer", id: 1 });
    expect(claimFinished(db, readings, at)).toEqual([]);
    expect(waitingMachines(db, subscription(3).endpoint)).toEqual([{ kind: "dryer", id: 1 }]);
  });

  it("does not fire for a machine that is offline or unreadable", () => {
    addSubscription(db, subscription(1), { kind: "washer", id: 1 }, "2026-11-28T12:00:00.000Z");

    expect(claimFinished(db, [reading(1, "offline")], "2026-11-28T13:00:00.000Z")).toEqual([]);
    expect(claimFinished(db, [reading(1, "error")], "2026-11-28T13:00:00.000Z")).toEqual([]);
    expect(waitingMachines(db, subscription(1).endpoint)).toHaveLength(1);
  });

  it("drops requests older than a day", () => {
    addSubscription(db, subscription(1), { kind: "washer", id: 1 }, "2026-11-27T11:00:00.000Z");

    expect(claimFinished(db, [], "2026-11-28T12:00:00.000Z")).toEqual([]);
    expect(waitingMachines(db, subscription(1).endpoint)).toEqual([]);
  });
});

describe("deliver", () => {
  it("sends the Korean finished message and counts what was accepted", async () => {
    const { sent, send } = fakeSender();

    const washer3 = { kind: "washer" as const, id: 3 };
    const dryer8 = { kind: "dryer" as const, id: 8 };

    const jobs = [
      { subscription: subscription(1), machine: washer3, payload: finishedPayload(washer3, { area: "다산", name: "3" }) },
      { subscription: subscription(2), machine: dryer8, payload: finishedPayload(dryer8, { area: "율곡", name: "3" }) },
    ];

    expect(await deliver(jobs, send)).toBe(2);
    expect(sent[0]?.payload).toEqual({ title: "다산관 3번 세탁기 끝났어요", body: "", tag: "laundry-washer-3", url: "/" });
    expect(sent[1]?.payload).toEqual({ title: "율곡관 3번 건조기 끝났어요", body: "", tag: "laundry-dryer-8", url: "/" });
  });

  it("names a machine without a known area by its number alone", () => {
    expect(finishedPayload({ kind: "washer", id: 3 }).title).toBe("3번 세탁기 끝났어요");
  });

  it("survives a gone subscription and an unreachable push service", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const washer1 = { kind: "washer" as const, id: 1 };
    const jobs = [{ subscription: subscription(1), machine: washer1, payload: finishedPayload(washer1) }];

    expect(await deliver(jobs, fakeSender(410).send)).toBe(0);
    expect(error).not.toHaveBeenCalled();

    expect(
      await deliver(jobs, async () => {
        throw new Error("offline");
      }),
    ).toBe(0);
    expect(error).toHaveBeenCalledOnce();
  });
});

describe("time increases", () => {
  it("tells everyone waiting on the machine, and keeps their finish request", () => {
    addSubscription(db, subscription(1), { kind: "washer", id: 1 }, "2026-11-28T12:00:00.000Z");
    addSubscription(db, subscription(2), { kind: "dryer", id: 1 }, "2026-11-28T12:00:00.000Z");

    const jobs = increaseJobs(db, [{ kind: "washer", id: 1, minutes: 7, remaining: 31 }]);

    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.subscription.endpoint).toBe(subscription(1).endpoint);
    expect(jobs[0]?.payload).toEqual({
      title: "세탁기 1 시간 +7분",
      body: "세탁기 1번의 남은 시간이 7분 늘었어요. 이제 31분 남았어요.",
      tag: "laundry-washer-1",
      url: "/",
    });
    expect(waitingMachines(db, subscription(1).endpoint)).toEqual([{ kind: "washer", id: 1 }]);
  });

  it("leaves out the minutes left when the machine doesn't report them", () => {
    expect(increasedPayload({ kind: "dryer", id: 2, minutes: 10, remaining: null }).body).toBe("건조기 2번의 남은 시간이 10분 늘었어요.");
  });
});

describe("poller", () => {
  it("notifies when a subscribed machine finishes, and only then", async () => {
    vi.stubEnv("LAUNDRY_VAPID_PUBLIC_KEY", KEYS.publicKey);
    vi.stubEnv("LAUNDRY_VAPID_PRIVATE_KEY", KEYS.privateKey);
    vi.stubEnv("LAUNDRY_VAPID_SUBJECT", "mailto:admin@example.com");

    const { sent, send } = fakeSender();
    usePushSender(send);
    await adoptToken(TOKEN, SESSION_MACHINES, []);
    addSubscription(db, subscription(1), { kind: "washer", id: 1 }, new Date().toISOString());

    healthySamsung();
    await pollOnce();
    expect(sent).toEqual([]);

    clearHealthCache();
    healthySamsung(readyWasher);
    await pollOnce();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.endpoint).toBe(subscription(1).endpoint);

    await pollOnce();
    expect(sent).toHaveLength(1);
  });

  it("notifies when a subscribed machine's time goes up, and keeps waiting for the finish", async () => {
    vi.stubEnv("LAUNDRY_VAPID_PUBLIC_KEY", KEYS.publicKey);
    vi.stubEnv("LAUNDRY_VAPID_PRIVATE_KEY", KEYS.privateKey);
    vi.stubEnv("LAUNDRY_VAPID_SUBJECT", "mailto:admin@example.com");

    const { sent, send } = fakeSender();
    usePushSender(send);
    await adoptToken(TOKEN, SESSION_MACHINES, []);
    addSubscription(db, subscription(1), { kind: "washer", id: 1 }, new Date().toISOString());

    // 100 minutes left, then a drop of one, then up to 110: one increase of 11 minutes.
    for (const remaining of [100, 99, 110]) {
      clearHealthCache();
      healthySamsung(withRemaining(remaining));
      await pollOnce();
    }

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.payload).toMatchObject({ title: "세탁기 1 시간 +11분" });

    clearHealthCache();
    healthySamsung(readyWasher);
    await pollOnce();
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.payload).toMatchObject({ title: "다산관 1번 세탁기 끝났어요", body: "" });
  });
});
