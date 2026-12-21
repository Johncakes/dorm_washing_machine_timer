import { vi } from "vitest";
import { z } from "zod";

export const SESSION_KEY = "a".repeat(64);
export const TOKEN = "test-token-for-local-checks-only-000";
export const DEVICE_ID = "0b3ccce9-6d58-fbc3-52ab-5dae2abb1ff4";
export const ORIGIN = "http://localhost:3000";

/** The machine list a session holds after discovering one washer. */
export const SESSION_MACHINES = [{ kind: "washer" as const, id: 1, deviceId: DEVICE_ID }];

/** A `GET /devices` item with the given main-component capabilities. */
export const listItem = (deviceId: string, ...capabilities: string[]) => ({
  deviceId,
  label: "device",
  components: [{ id: "main", capabilities: capabilities.map((id) => ({ id })) }],
});

/** One SmartThings capability attribute as it appears in raw JSON. */
export interface RawAttribute {
  value?: string | number | null;
  timestamp?: string;
}

/** The parts of a raw `GET /devices/{id}/status` body the tests build. */
export interface RawWasherStatus {
  components?: {
    main?: {
      "samsungce.washerOperatingState"?: {
        operatingState?: RawAttribute;
        remainingTime?: RawAttribute;
        operationTime?: RawAttribute;
        progress?: RawAttribute;
        washerJobPhase?: RawAttribute;
      };
      washerOperatingState?: { machineState?: RawAttribute; completionTime?: RawAttribute };
      "samsungce.dryerOperatingState"?: {
        operatingState?: RawAttribute;
        remainingTime?: RawAttribute;
        operationTime?: RawAttribute;
        progress?: RawAttribute;
        dryerJobPhase?: RawAttribute;
        dryerJobState?: RawAttribute;
      };
      dryerOperatingState?: { machineState?: RawAttribute; completionTime?: RawAttribute };
      "samsungce.doorState"?: { doorState?: RawAttribute };
    };
  };
}

export const runningWasher: RawWasherStatus = {
  components: {
    main: {
      "samsungce.washerOperatingState": {
        operatingState: { value: "running" },
        remainingTime: { value: 100, timestamp: "2026-11-06T12:35:00Z" },
        operationTime: { value: 146 },
        progress: { value: 32 },
        washerJobPhase: { value: "drumCleaning" },
      },
    },
  },
};

export const runningDryer: RawWasherStatus = {
  components: {
    main: {
      "samsungce.dryerOperatingState": {
        operatingState: { value: "running" },
        remainingTime: { value: 42, timestamp: "2026-11-06T12:34:00Z" },
        operationTime: { value: 80 },
        progress: { value: 48 },
        dryerJobPhase: { value: "drying" },
      },
    },
  },
};

export function apiRequest(
  path: string,
  {
    method = "GET",
    body,
    cookie,
    origin = ORIGIN,
    base = ORIGIN,
    forwardedFor,
  }: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    body?: unknown;
    cookie?: string;
    origin?: string;
    base?: string;
    /** The client address a proxy in front would report. */
    forwardedFor?: string;
  } = {},
): Request {
  const headers = new Headers({ host: new URL(base).host });

  if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);

  if (cookie) headers.set("cookie", cookie);

  if (method !== "GET") {
    headers.set("origin", origin);
    headers.set("content-type", "application/json");
  }

  return new Request(`${base}/api/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type SamsungHandler = (url: string, init: RequestInit) => Response | Promise<Response>;

const DEVICES_URL = "https://api.smartthings.com/v1/devices";

/** Failures Samsung gives for the whole token, so the list call fails with them too. */
const TOKEN_WIDE = new Set([401, 402, 429]);

const PlainListSchema = z.object({ items: z.array(z.looseObject({ deviceId: z.string() })), _links: z.unknown().optional() });
const StatusSchema = z.object({ components: z.record(z.string(), z.record(z.string(), z.json())).optional() });
const HealthSchema = z.object({ state: z.string().optional() });

/**
 * Answers `GET /devices?includeStatus=true&includeHealth=true` the way Samsung does,
 * from what `handler` says for `/devices`, `/devices/{id}/status` and `/health`, so
 * tests can describe one device at a time. A device whose status fails is left out
 * of the list, unless the failure is token-wide, which fails the whole list.
 */
async function statusList(handler: SamsungHandler, url: string, init: RequestInit): Promise<Response> {
  const query = new URL(url).searchParams;
  query.delete("includeStatus");
  query.delete("includeHealth");

  const rest = query.toString();
  const list = await handler(rest ? `${DEVICES_URL}?${rest}` : DEVICES_URL, init);

  if (!list.ok) return list;

  const body = PlainListSchema.parse(await list.json());
  const items = [];

  for (const item of body.items) {
    const status = await handler(`${DEVICES_URL}/${item.deviceId}/status`, init);

    if (TOKEN_WIDE.has(status.status)) return status;

    if (!status.ok) continue;

    const { components = {} } = StatusSchema.parse(await status.json());
    const health = await handler(`${DEVICES_URL}/${item.deviceId}/health`, init);
    const healthState = health.ok ? HealthSchema.parse(await health.json()) : null;

    items.push({
      ...item,
      healthState,
      components: Object.entries(components).map(([id, capabilities]) => ({
        id,
        capabilities: Object.entries(capabilities).map(([capability, status]) => ({ id: capability, status })),
      })),
    });
  }

  return Response.json({ ...body, items });
}

/**
 * Stubs global fetch with a SmartThings mock and returns the spy. The one-call
 * status list is built from the handler's per-device answers, unless
 * `servesStatusList` says the handler answers it itself.
 */
export function mockSamsung(handler: SamsungHandler, { servesStatusList = false } = {}) {
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const isStatusList = url.startsWith(`${DEVICES_URL}?`) && new URL(url).searchParams.get("includeStatus") === "true";

    return isStatusList && !servesStatusList ? statusList(handler, url, init ?? {}) : handler(url, init ?? {});
  });

  vi.stubGlobal("fetch", spy);

  return spy;
}

/** A well-behaved SmartThings API: one washer in /devices, `status` for /status, ONLINE for /health. */
export function healthySamsung(status: RawWasherStatus = runningWasher) {
  return mockSamsung((url, init) => {
    if (init.method !== "GET" || init.redirect !== "manual") throw new Error("unexpected request options");

    if (new Headers(init.headers).get("authorization") !== `Bearer ${TOKEN}`) throw new Error("wrong token");

    if (url === "https://api.smartthings.com/v1/devices")
      return Response.json({ items: [listItem(DEVICE_ID, "samsungce.washerOperatingState")], _links: {} });

    if (!url.startsWith(`https://api.smartthings.com/v1/devices/${DEVICE_ID}/`)) throw new Error(`unexpected url ${url}`);

    return Response.json(url.endsWith("/health") ? { state: "ONLINE" } : status);
  });
}

export const noSamsung = () =>
  mockSamsung(() => {
    throw new Error("must not contact Samsung");
  });

export const cookiePair = (setCookie: string | null) => setCookie!.split(";")[0];
