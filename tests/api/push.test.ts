import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { GET as pushConfig, POST as push } from "@/app/api/laundry/push/route";
import type { PushRequest } from "@/lib/laundry/types";
import { clearHealthCache } from "@/lib/server/health-cache";
import { adoptToken, pollOnce, resetPoller, startPoller, usageLog } from "@/lib/server/poller";
import { MAX_SUBSCRIBERS_PER_MACHINE, addSubscription, resetSignupLimit } from "@/lib/server/push";
import { SESSION_KEY, SESSION_MACHINES, TOKEN, apiRequest, healthySamsung } from "../helpers";

const KEYS = webpush.generateVAPIDKeys();

const SUBSCRIPTION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/route-test",
  keys: { p256dh: "BNcR-p256dh", auth: "auth-secret" },
};

const WASHER_1 = { kind: "washer" as const, id: 1 };

const post = (body: PushRequest | { action: string }) => push(apiRequest("laundry/push", { method: "POST", body }));

beforeEach(async () => {
  vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
  vi.stubEnv("LAUNDRY_VAPID_PUBLIC_KEY", KEYS.publicKey);
  vi.stubEnv("LAUNDRY_VAPID_PRIVATE_KEY", KEYS.privateKey);
  vi.stubEnv("LAUNDRY_VAPID_SUBJECT", "mailto:admin@example.com");
  clearHealthCache();
  resetSignupLimit();
  resetPoller();
  healthySamsung();
  await startPoller(":memory:");
  await adoptToken(TOKEN, SESSION_MACHINES, []);
});

afterEach(() => resetPoller());

describe("GET /api/laundry/push", () => {
  it("hands out the public key, or null when push is off", async () => {
    expect(await (await pushConfig(apiRequest("laundry/push"))).json()).toEqual({ publicKey: KEYS.publicKey });

    vi.stubEnv("LAUNDRY_VAPID_PRIVATE_KEY", "");
    expect(await (await pushConfig(apiRequest("laundry/push"))).json()).toEqual({ publicKey: null });
  });
});

describe("POST /api/laundry/push", () => {
  it("subscribes to a running machine, lists it and cancels it", async () => {
    await pollOnce();
    expect((await post({ action: "subscribe", subscription: SUBSCRIPTION, machine: WASHER_1 })).status).toBe(200);

    const listed = await post({ action: "list", endpoint: SUBSCRIPTION.endpoint });
    expect(await listed.json()).toEqual({ waiting: [WASHER_1] });

    const cancelled = await post({ action: "cancel", endpoint: SUBSCRIPTION.endpoint, machine: WASHER_1 });
    expect(await cancelled.json()).toEqual({ waiting: [] });
  });

  it("refuses machines that aren't running", async () => {
    const response = await post({ action: "subscribe", subscription: SUBSCRIPTION, machine: { kind: "dryer" as const, id: 2 } });

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("PUSH_NOT_RUNNING");
  });

  it("refuses endpoints that aren't a browser push service", async () => {
    const response = await post({
      action: "subscribe",
      subscription: { ...SUBSCRIPTION, endpoint: "https://intranet.example/hook" },
      machine: WASHER_1,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("PUSH_BAD_SUBSCRIPTION");
    expect((await post({ action: "list", endpoint: "http://fcm.googleapis.com/x" })).status).toBe(400);
    expect((await post({ action: "nope" })).status).toBe(400);
  });

  it("limits how many sign-ups one client makes", async () => {
    await pollOnce();

    const signUp = (n: number, client: string) =>
      push(
        apiRequest("laundry/push", {
          method: "POST",
          forwardedFor: client,
          body: { action: "subscribe", subscription: { ...SUBSCRIPTION, endpoint: `${SUBSCRIPTION.endpoint}-${n}` }, machine: WASHER_1 },
        }),
      );

    for (let n = 0; n < 20; n++) expect((await signUp(n, "203.0.113.7")).status).toBe(200);

    const refused = await signUp(20, "203.0.113.7");

    expect(refused.status).toBe(429);
    expect((await refused.json()).code).toBe("RATE_LIMIT");
    expect((await signUp(21, "198.51.100.2")).status).toBe(200);
  });

  it("caps how many browsers wait on one machine, but lets one already waiting renew", async () => {
    await pollOnce();

    const db = usageLog()!;

    for (let n = 0; n < MAX_SUBSCRIBERS_PER_MACHINE; n++)
      addSubscription(db, { ...SUBSCRIPTION, endpoint: `${SUBSCRIPTION.endpoint}-${n}` }, WASHER_1, new Date().toISOString());

    const full = await post({ action: "subscribe", subscription: SUBSCRIPTION, machine: WASHER_1 });

    expect(full.status).toBe(429);

    const renewed = await post({
      action: "subscribe",
      subscription: { ...SUBSCRIPTION, endpoint: `${SUBSCRIPTION.endpoint}-0` },
      machine: WASHER_1,
    });

    expect(renewed.status).toBe(200);
  });

  it("says push is unavailable without VAPID keys", async () => {
    vi.stubEnv("LAUNDRY_VAPID_PUBLIC_KEY", "");
    const response = await post({ action: "list", endpoint: SUBSCRIPTION.endpoint });

    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("PUSH_UNAVAILABLE");
  });

  it("rejects cross-origin requests", async () => {
    const response = await push(
      apiRequest("laundry/push", { method: "POST", body: { action: "list", endpoint: SUBSCRIPTION.endpoint }, origin: "http://evil.test" }),
    );

    expect(response.status).toBe(403);
  });
});
