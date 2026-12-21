import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "@/lib/server/db";
import { clearWebhookKeys, isSmartThingsUrl, parseWebhook, verifyWebhook } from "@/lib/server/oauth";
import {
  EVENT_RESYNC_MS,
  FALLBACK_RESYNC_MS,
  adoptToken,
  applyWebhookEvents,
  pollOnce,
  pollerStatus,
  resetPoller,
  tokenExpiresBy,
  usePollerDatabase,
} from "@/lib/server/poller";
import { DEVICE_ID, SESSION_KEY, SESSION_MACHINES, TOKEN, mockSamsung, runningWasher } from "../helpers";

const INSTALLED_APP_ID = "11111111-2222-3333-4444-555555555555";
const WEBHOOK_URL = "https://laundry.example/api/smartthings/webhook";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = publicKey.export({ type: "spki", format: "pem" }).toString();

/** A webhook request signed the way SmartThings signs them. */
function signedRequest(body: string, { date = new Date().toUTCString(), key = privateKey } = {}) {
  const digest = `SHA-256=${createHash("sha256").update(body).digest("base64")}`;
  const signing = [`(request-target): post /api/smartthings/webhook`, `digest: ${digest}`, `date: ${date}`].join("\n");
  const signature = createSign("sha256").update(signing).sign(key, "base64");

  return new Request(WEBHOOK_URL, {
    method: "POST",
    headers: {
      digest,
      date,
      authorization: `Signature keyId="/pl/test/abc",signature="${signature}",headers="(request-target) digest date",algorithm="rsa-sha256"`,
    },
    body,
  });
}

const fetchKey = async (url: string) => (url === "https://key.smartthings.com/pl/test/abc" ? PEM : null);

const eventBody = (value: string) =>
  JSON.stringify({
    messageType: "EVENT",
    eventData: {
      installedApp: { installedAppId: INSTALLED_APP_ID },
      events: [
        {
          eventType: "DEVICE_EVENT",
          eventTime: "2026-12-17T05:00:00Z",
          deviceEvent: {
            deviceId: DEVICE_ID,
            componentId: "main",
            capability: "samsungce.washerOperatingState",
            attribute: "operatingState",
            value,
            stateChange: true,
          },
        },
      ],
    },
  });

describe("webhook signatures", () => {
  beforeEach(() => clearWebhookKeys());

  it("accepts a correctly signed body", async () => {
    const body = eventBody("ready");

    expect(await verifyWebhook(signedRequest(body), body, { fetchKey })).toBe(true);
  });

  it("refuses a changed body, an old date and another key", async () => {
    const body = eventBody("ready");

    expect(await verifyWebhook(signedRequest(body), eventBody("running"), { fetchKey })).toBe(false);
    expect(await verifyWebhook(signedRequest(body, { date: new Date(Date.now() - 3_600_000).toUTCString() }), body, { fetchKey })).toBe(
      false,
    );

    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;

    expect(await verifyWebhook(signedRequest(body, { key: other }), body, { fetchKey })).toBe(false);
    expect(await verifyWebhook(new Request(WEBHOOK_URL, { method: "POST", body }), body, { fetchKey })).toBe(false);
  });
});

describe("parseWebhook", () => {
  it("reads device events and skips unknown ones", () => {
    const message = parseWebhook(eventBody("ready"));

    expect(message).toMatchObject({
      type: "events",
      installedAppId: INSTALLED_APP_ID,
      events: [{ kind: "attribute", deviceId: DEVICE_ID, attribute: "operatingState", value: "ready", at: "2026-12-17T05:00:00Z" }],
    });
  });

  it("reads confirmations, and only follows SmartThings links", () => {
    expect(
      parseWebhook(JSON.stringify({ messageType: "CONFIRMATION", confirmationData: { confirmationUrl: "https://api.smartthings.com/x" } })),
    ).toEqual({
      type: "confirmation",
      confirmationUrl: "https://api.smartthings.com/x",
    });
    expect(isSmartThingsUrl("https://api.smartthings.com/x")).toBe(true);
    expect(isSmartThingsUrl("https://evil.example/smartthings.com")).toBe(false);
    expect(isSmartThingsUrl("http://api.smartthings.com/x")).toBe(false);
    expect(parseWebhook("not json")).toEqual({ type: "ignored" });
  });
});

describe("OAuth accounts", () => {
  let db: DatabaseSync;

  beforeEach(() => {
    vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
    vi.stubEnv("LAUNDRY_ST_CLIENT_ID", "client");
    vi.stubEnv("LAUNDRY_ST_CLIENT_SECRET", "secret");
    resetPoller();
    db = openDatabase(":memory:");
    usePollerDatabase(db);
  });

  afterEach(() => resetPoller());

  /** The operating state the usage log last recorded for the washer. */
  const operatingState = () =>
    db.prepare("SELECT value FROM attribute_state WHERE device_id = ? AND attribute = 'operatingState'").get(DEVICE_ID)?.value;

  /** SmartThings answering the one-call reread and subscription requests; counts each kind. */
  function samsung() {
    const calls = { list: 0, subscriptions: 0, other: 0 };

    const fetch = mockSamsung(
      (url) => {
        if (url === "https://api.smartthings.com/v1/devices?includeStatus=true&includeHealth=true") {
          calls.list++;
          const main = runningWasher.components?.main ?? {};

          return Response.json({
            items: [
              {
                deviceId: DEVICE_ID,
                healthState: { state: "ONLINE" },
                components: [{ id: "main", capabilities: Object.entries(main).map(([id, status]) => ({ id, status })) }],
              },
            ],
          });
        }

        if (url === `https://api.smartthings.com/v1/installedapps/${INSTALLED_APP_ID}/subscriptions`) {
          calls.subscriptions++;

          return Response.json({});
        }

        calls.other++;

        return new Response("", { status: 404 });
      },
      { servesStatusList: true },
    );

    return { calls, fetch };
  }

  const grant = { accessToken: TOKEN, refreshToken: "refresh", expiresAt: Date.now() + 86_400_000, installedAppId: INSTALLED_APP_ID };

  it("rereads with one call, then serves events without asking Samsung", async () => {
    const { calls } = samsung();
    const now = Date.now();

    await adoptToken(TOKEN, SESSION_MACHINES, [], { grant });
    await pollOnce(now);

    expect(calls.list).toBe(1);
    expect(calls.other).toBe(0);
    expect(operatingState()).toBe('"running"');
    expect(pollerStatus(now).accounts[0]).toMatchObject({ oauth: true, tokenExpiresBy: null });

    // Before any event has arrived, it rereads every minute.
    await pollOnce(now + 10_000);
    expect(calls.list).toBe(1);
    await pollOnce(now + FALLBACK_RESYNC_MS);
    expect(calls.list).toBe(2);
    expect(calls.subscriptions).toBeGreaterThan(0);

    // An event changes the reading straight away and slows the rereads down.
    const message = parseWebhook(eventBody("ready"));

    if (message.type !== "events") throw new Error("expected events");

    applyWebhookEvents(message.installedAppId, message.events, [], now + FALLBACK_RESYNC_MS + 1_000);

    // The event starts a read from the snapshots by itself.
    await vi.waitFor(() => expect(operatingState()).toBe('"ready"'));
    expect(pollerStatus().accounts[0]?.events).toBe(true);

    await pollOnce(now + 2 * FALLBACK_RESYNC_MS + 1_000);
    expect(calls.list).toBe(2);
    await pollOnce(now + FALLBACK_RESYNC_MS + EVENT_RESYNC_MS);
    expect(calls.list).toBe(3);
  });

  it("never reports an OAuth-only setup as unconnected or expiring", async () => {
    samsung();
    await adoptToken(TOKEN, SESSION_MACHINES, [], { grant });

    const end = Date.parse(tokenExpiresBy() ?? "");

    expect(end - Date.now()).toBeGreaterThan(24 * 3_600_000);
  });

  it("reads a machine two accounts share with the OAuth one", async () => {
    const { calls } = samsung();

    await adoptToken(TOKEN, SESSION_MACHINES, []);
    await adoptToken(TOKEN, SESSION_MACHINES, [], { grant });
    await pollOnce();

    expect(calls.list).toBe(1);
    expect(calls.other).toBe(0);
    expect(pollerStatus().accounts.map((account) => account.machineCount)).toEqual([0, 1]);
  });

  it("renews the access token before it runs out", async () => {
    samsung();
    const fetch = vi.mocked(globalThis.fetch);
    const base = fetch.getMockImplementation();

    fetch.mockImplementation(async (input, init) => {
      if (String(input) === "https://api.smartthings.com/oauth/token")
        return Response.json({
          access_token: "new-access-token-0000000",
          refresh_token: "refresh-2",
          expires_in: 86_399,
          installed_app_id: INSTALLED_APP_ID,
        });

      return base ? base(input, init) : new Response("", { status: 500 });
    });

    await adoptToken(TOKEN, SESSION_MACHINES, [], { grant: { ...grant, expiresAt: Date.now() + 60_000 } });
    await pollOnce();

    const tokenCalls = fetch.mock.calls.filter(([input]) => String(input).endsWith("/oauth/token"));

    expect(tokenCalls).toHaveLength(1);
    expect(String(tokenCalls[0]?.[1]?.body)).toContain("grant_type=refresh_token");
    expect(pollerStatus().accounts[0]?.state).toBe("connected");
  });
});
