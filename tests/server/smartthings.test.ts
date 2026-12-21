import { describe, expect, it } from "vitest";
import type { MachineKind } from "@/lib/laundry/types";
import type { DeviceEntry } from "@/lib/server/devices";
import {
  DeviceHealthSchema,
  DeviceStatusSchema,
  UpstreamError,
  discoverMachines,
  labelNumber,
  normalizeStatus,
  readMachineStatuses,
} from "@/lib/server/smartthings";
import { type RawAttribute, type RawWasherStatus, TOKEN, listItem, mockSamsung, runningDryer, runningWasher } from "../helpers";

interface Machine {
  kind: MachineKind;
  id: number;
}

const WASHER_5: Machine = { kind: "washer", id: 5 };
const DRYER_3: Machine = { kind: "dryer", id: 3 };

/** Parses raw JSON the same way `readMachineStatuses` does, then normalizes it. */
const read = (raw: RawWasherStatus | null, health: { state: string } | null, checkedAt?: string, machine = WASHER_5) =>
  normalizeStatus(machine, DeviceStatusSchema.parse(raw), health ? DeviceHealthSchema.parse(health) : null, checkedAt);

type ModernPatch = Partial<Record<"operatingState" | "remainingTime" | "operationTime" | "progress", RawAttribute | undefined>>;

/** `runningWasher` with some modern-capability attributes replaced. */
const withModern = (patch: ModernPatch): RawWasherStatus => ({
  components: {
    main: {
      "samsungce.washerOperatingState": { ...runningWasher.components?.main?.["samsungce.washerOperatingState"], ...patch },
    },
  },
});

describe("normalizeStatus", () => {
  it("reports real values from a running washer", () => {
    expect(read(runningWasher, { state: "ONLINE" }, "2026-11-06T12:36:00Z")).toMatchObject({
      kind: "washer",
      id: 5,
      status: "running",
      remaining: 100,
      total: 146,
      progress: 32,
      course: "무세제 통세척",
      online: true,
      healthKnown: true,
      updatedAt: "2026-11-06T12:35:00Z",
      checkedAt: "2026-11-06T12:36:00Z",
      live: true,
    });
  });

  it("does not show remaining time when offline, paused, or missing", () => {
    expect(read(runningWasher, { state: "OFFLINE" })).toMatchObject({ status: "offline", remaining: null });

    const paused: RawWasherStatus = {
      components: {
        main: {
          ...withModern({ operatingState: { value: "paused" } }).components?.main,
          washerOperatingState: { machineState: { value: "run" } },
        },
      },
    };

    expect(read(paused, null)).toMatchObject({ status: "paused", remaining: null });
    expect(read(withModern({ remainingTime: undefined }), null).remaining).toBeNull();
    expect(read(withModern({ remainingTime: { value: null } }), null).remaining).toBeNull();
    expect(read(withModern({ remainingTime: { value: -1 } }), null).remaining).toBeNull();
  });

  it("treats malformed attributes as unknown instead of guessing", () => {
    const state = read(withModern({ remainingTime: { value: "soon" }, operatingState: { value: "exploding" } }), null);

    expect(state).toMatchObject({ status: "unavailable", remaining: null });
  });

  it("falls back to the legacy capability and to unavailable", () => {
    const legacy: RawWasherStatus = { components: { main: { washerOperatingState: { machineState: { value: "stop" } } } } };

    expect(read(legacy, null)).toMatchObject({ status: "ready", course: "작동하지 않음", healthKnown: false });
    expect(read({}, null)).toMatchObject({ status: "unavailable", course: "상태 확인 필요" });
    expect(read(null, null).status).toBe("unavailable");
  });

  it("clamps progress and ignores non-positive durations", () => {
    const state = read(withModern({ progress: { value: 140 }, operationTime: { value: 0 } }), null);

    expect(state.progress).toBe(100);
    expect(state.total).toBeNull();
  });

  describe("door state", () => {
    /** A washer that stopped at `stoppedAt` and whose door last changed at `doorAt`. */
    const stopped = (door: RawAttribute | undefined, stoppedAt = "2026-11-06T13:00:00Z"): RawWasherStatus => ({
      components: {
        main: {
          "samsungce.washerOperatingState": { operatingState: { value: "ready", timestamp: stoppedAt } },
          "samsungce.doorState": door ? { doorState: door } : undefined,
        },
      },
    });

    it("flags laundry left inside when the door has stayed closed since the cycle ended", () => {
      expect(read(stopped({ value: "closed", timestamp: "2026-11-06T12:00:00Z" }), null)).toMatchObject({
        status: "ready",
        door: "closed",
        unopenedSinceStop: true,
      });
    });

    it("does not flag laundry once the door was opened after the cycle ended", () => {
      expect(read(stopped({ value: "closed", timestamp: "2026-11-06T13:05:00Z" }), null)).toMatchObject({
        door: "closed",
        unopenedSinceStop: false,
      });
      expect(read(stopped({ value: "open", timestamp: "2026-11-06T12:00:00Z" }), null)).toMatchObject({
        door: "open",
        unopenedSinceStop: false,
      });
    });

    it("stays unknown without a door sensor, timestamps, or while running", () => {
      expect(read(stopped(undefined), null)).toMatchObject({ door: null, unopenedSinceStop: null });
      expect(read(stopped({ value: "closed" }), null)).toMatchObject({ door: "closed", unopenedSinceStop: null });
      expect(read(stopped({ value: "ajar" }), null)).toMatchObject({ door: null, unopenedSinceStop: null });
      expect(read(runningWasher, null)).toMatchObject({ door: null, unopenedSinceStop: null });
    });

    it("hides the door reading when the washer is offline", () => {
      const state = read(stopped({ value: "closed", timestamp: "2026-11-06T12:00:00Z" }), { state: "OFFLINE" });

      expect(state).toMatchObject({ status: "offline", door: null, unopenedSinceStop: null });
    });
  });
});

describe("normalizeStatus for dryers", () => {
  it("reads the dryer capability, not the washer one", () => {
    expect(read(runningDryer, { state: "ONLINE" }, undefined, DRYER_3)).toMatchObject({
      kind: "dryer",
      id: 3,
      status: "running",
      remaining: 42,
      total: 80,
      progress: 48,
      course: "건조",
    });

    // A washer reading on a machine configured as a dryer is ignored, not misread.
    expect(read(runningWasher, null, undefined, DRYER_3)).toMatchObject({ status: "unavailable", remaining: null });
  });

  it("reads a real running dryer's reported values", () => {
    // Shape recorded from a Samsung dryer on 2026-11-27: job state only, no job phase or operation time.
    const real: RawWasherStatus = {
      components: {
        main: {
          "samsungce.dryerOperatingState": {
            operatingState: { value: "running" },
            dryerJobState: { value: "aIDrying" },
            remainingTime: { value: 101 },
            progress: { value: 1 },
          },
          dryerOperatingState: { machineState: { value: "run" }, completionTime: { value: "2026-11-27T10:22:57Z" } },
        },
      },
    };

    expect(read(real, { state: "ONLINE" }, undefined, DRYER_3)).toMatchObject({
      status: "running",
      remaining: 101,
      progress: 1,
      total: null,
      course: "AI 건조",
      completionTime: "2026-11-27T10:22:57Z",
    });
  });

  describe("a finished cycle stuck on running", () => {
    // Recorded from Dryer 3 on 2026-11-28: finished at 04:37Z, still "running" hours later.
    const stuck = (power: number | null = 0, progress = 100, jobState = "finished") => ({
      components: {
        main: {
          "samsungce.dryerOperatingState": {
            operatingState: { value: "running", timestamp: "2026-11-28T03:52:51.654Z" },
            dryerJobState: { value: jobState, timestamp: "2026-11-28T04:37:54.968Z" },
            progress: { value: progress, timestamp: "2026-11-28T04:37:26.282Z" },
            remainingTime: { value: 1, timestamp: "2026-11-28T04:36:54.225Z" },
          },
          dryerOperatingState: { machineState: { value: "run" } },
          ...(power !== null && { powerConsumptionReport: { powerConsumption: { value: { power } } } }),
        },
      },
    });

    // RawWasherStatus doesn't model the power report, so parse the body directly.
    const readStuck = (body: ReturnType<typeof stuck>, checkedAt: string) =>
      normalizeStatus(DRYER_3, DeviceStatusSchema.parse(body), null, checkedAt);

    it("shows it as done once nothing has changed for 10 minutes and no power is drawn", () => {
      expect(readStuck(stuck(), "2026-11-28T07:16:51Z")).toMatchObject({ status: "ready", remaining: null, course: "완료" });
      expect(readStuck(stuck(null), "2026-11-28T07:16:51Z")).toMatchObject({ status: "ready" });
    });

    it("keeps it running while it is recent, drawing power, or not finished", () => {
      expect(readStuck(stuck(), "2026-11-28T04:40:00Z")).toMatchObject({ status: "running", remaining: 1 });
      expect(readStuck(stuck(450), "2026-11-28T07:16:51Z").status).toBe("running");
      expect(readStuck(stuck(0, 80, "drying"), "2026-11-28T07:16:51Z").status).toBe("running");
    });

    it("dates the stop from the last cycle change when checking the door", () => {
      const withDoor = (timestamp: string) => {
        const body = stuck();

        return { components: { main: { ...body.components.main, "samsungce.doorState": { doorState: { value: "closed", timestamp } } } } };
      };

      expect(
        normalizeStatus(DRYER_3, DeviceStatusSchema.parse(withDoor("2026-11-28T03:50:00Z")), null, "2026-11-28T07:16:51Z"),
      ).toMatchObject({
        status: "ready",
        unopenedSinceStop: true,
      });
      expect(
        normalizeStatus(DRYER_3, DeviceStatusSchema.parse(withDoor("2026-11-28T05:00:00Z")), null, "2026-11-28T07:16:51Z"),
      ).toMatchObject({
        status: "ready",
        unopenedSinceStop: false,
      });
    });
  });

  it("uses the dryer fallback course without a job phase", () => {
    const noPhase: RawWasherStatus = {
      components: { main: { "samsungce.dryerOperatingState": { operatingState: { value: "running" } } } },
    };

    expect(read(noPhase, null, undefined, DRYER_3).course).toBe("건조 중");
  });
});

const ID_A = "00000000-0000-4000-8000-00000000000a";
const ID_B = "00000000-0000-4000-8000-00000000000b";

const DEVICES: DeviceEntry[] = [
  { kind: "washer", id: 1, deviceId: ID_A },
  { kind: "dryer", id: 2, deviceId: ID_B },
];

/** Answers per device ID; `fail` maps a device ID to an HTTP status for its /status call. */
const samsungFor = (fail: Partial<Record<string, number>> = {}) =>
  mockSamsung((url) => {
    if (url === "https://api.smartthings.com/v1/devices")
      return Response.json({ items: [listItem(ID_A, "samsungce.washerOperatingState"), listItem(ID_B, "samsungce.dryerOperatingState")] });

    const deviceId = url.split("/devices/")[1]?.split("/")[0] ?? "";
    const failStatus = fail[deviceId];

    if (url.endsWith("/health")) return Response.json({ state: "ONLINE" });

    if (failStatus) return new Response("", { status: failStatus });

    return Response.json(deviceId === ID_B ? runningDryer : runningWasher);
  });

describe("readMachineStatuses", () => {
  it("reads every configured machine with one shared check time", async () => {
    const fetch = samsungFor();
    const machines = await readMachineStatuses(TOKEN, DEVICES);

    expect(machines).toMatchObject([
      { kind: "washer", id: 1, status: "running", remaining: 100 },
      { kind: "dryer", id: 2, status: "running", remaining: 42 },
    ]);

    expect(machines[0]?.checkedAt).toBe(machines[1]?.checkedAt);
    // One list call carries every machine's status and health.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows a machine missing from the list as unavailable and keeps the others", async () => {
    samsungFor({ [ID_B]: 404 });

    expect(await readMachineStatuses(TOKEN, DEVICES)).toMatchObject([
      { id: 1, status: "running" },
      { kind: "dryer", id: 2, status: "unavailable", remaining: null, course: "SmartThings에서 기기를 찾지 못했어요" },
    ]);
  });

  it("throws token-wide failures", async () => {
    samsungFor({ [ID_B]: 401 });
    await expect(readMachineStatuses(TOKEN, DEVICES)).rejects.toMatchObject({ status: 401 });

    samsungFor({ [ID_A]: 429 });
    await expect(readMachineStatuses(TOKEN, DEVICES)).rejects.toMatchObject({ status: 429 });
  });

  it("throws when every machine fails, and without any configured machine", async () => {
    samsungFor({ [ID_A]: 404, [ID_B]: 404 });
    await expect(readMachineStatuses(TOKEN, DEVICES)).rejects.toMatchObject({ status: 404 });
    await expect(readMachineStatuses(TOKEN, [])).rejects.toBeInstanceOf(UpstreamError);
  });

  it("never requests a malformed device ID", async () => {
    const fetch = samsungFor();

    await expect(readMachineStatuses(TOKEN, [{ kind: "washer", id: 1, deviceId: "../../locations" }])).rejects.toMatchObject({
      status: 404,
    });

    expect(fetch).not.toHaveBeenCalled();
  });
});

const LIST_URL = "https://api.smartthings.com/v1/devices";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("discoverMachines", () => {
  const labeled = (deviceId: string, label: string | null, capability: string) => ({ ...listItem(deviceId, capability), label });

  it("numbers machines by the number in their label", async () => {
    // The real account's order and labels on 2026-11-28.
    mockSamsung(() =>
      Response.json({
        items: [
          labeled(uuid(1), "Dryer 3", "dryerOperatingState"),
          labeled(uuid(2), "Dryer 5", "dryerOperatingState"),
          labeled(uuid(3), "Dryer 4", "dryerOperatingState"),
          labeled(uuid(4), "Dryer 1", "dryerOperatingState"),
          labeled(uuid(5), "Dryer 2", "dryerOperatingState"),
          labeled(uuid(6), "Washer 1", "washerOperatingState"),
          labeled(uuid(7), "Washer 2", "washerOperatingState"),
          labeled(uuid(8), "Washer 5", "washerOperatingState"),
          labeled(uuid(9), "Washer", "washerOperatingState"),
          labeled(uuid(10), "Washer 4", "washerOperatingState"),
        ],
      }),
    );

    const machines = await discoverMachines(TOKEN);
    const byName = Object.fromEntries(machines.map((m) => [`${m.kind} ${m.id}`, m.deviceId]));

    expect(byName).toEqual({
      "washer 1": uuid(6),
      "washer 2": uuid(7),
      "washer 3": uuid(9), // unnumbered "Washer" takes the free slot
      "washer 4": uuid(10),
      "washer 5": uuid(8),
      "dryer 1": uuid(4),
      "dryer 2": uuid(5),
      "dryer 3": uuid(1),
      "dryer 4": uuid(3),
      "dryer 5": uuid(2),
    });

    expect(machines.map((m) => `${m.kind} ${m.id}`).slice(0, 2)).toEqual(["washer 1", "washer 2"]);
  });

  it("gives duplicate or out-of-range numbers the lowest free slot", async () => {
    mockSamsung(() =>
      Response.json({
        items: [
          labeled(uuid(1), "Washer 7", "washerOperatingState"),
          labeled(uuid(2), "Washer 2", "washerOperatingState"),
          labeled(uuid(3), "Washer 2", "washerOperatingState"),
          labeled(uuid(4), null, "washerOperatingState"),
        ],
      }),
    );

    expect((await discoverMachines(TOKEN)).map((m) => [m.id, m.deviceId])).toEqual([
      [1, uuid(1)],
      [2, uuid(2)],
      [3, uuid(3)],
      [4, uuid(4)],
    ]);
  });

  it("reads the machine number from a label", () => {
    expect(labelNumber("Dryer 3")).toBe(3);
    expect(labelNumber("세탁기 2번")).toBe(2);
    expect(labelNumber("Floor 2 washer 4")).toBe(4);
    expect(labelNumber("Washer")).toBeNull();
    expect(labelNumber("Washer 0")).toBeNull();
    expect(labelNumber("Washer 12")).toBeNull();
    expect(labelNumber(null)).toBeNull();
  });

  it("falls back to first come, first served without label numbers", async () => {
    mockSamsung(() =>
      Response.json({
        items: [
          listItem(uuid(1), "samsungce.dryerOperatingState"),
          listItem(uuid(2), "switch"),
          listItem(uuid(3), "washerOperatingState"),
          listItem(uuid(4), "dryerOperatingState"),
          listItem(uuid(5), "samsungce.washerOperatingState"),
          null,
        ],
      }),
    );

    expect(await discoverMachines(TOKEN)).toEqual([
      { kind: "washer", id: 1, deviceId: uuid(3) },
      { kind: "washer", id: 2, deviceId: uuid(5) },
      { kind: "dryer", id: 1, deviceId: uuid(1) },
      { kind: "dryer", id: 2, deviceId: uuid(4) },
    ]);
  });

  it("keeps at most five of a kind and skips malformed device IDs", async () => {
    const washers = Array.from({ length: 7 }, (_, i) => listItem(uuid(i + 1), "washerOperatingState"));

    mockSamsung(() => Response.json({ items: [listItem("not-a-uuid", "washerOperatingState"), ...washers] }));

    const machines = await discoverMachines(TOKEN);

    expect(machines.map((m) => m.id)).toEqual([1, 2, 3, 4, 5]);
    expect(machines[0]?.deviceId).toBe(uuid(1));
  });

  it("follows pages on the devices API only", async () => {
    const fetch = mockSamsung((url) =>
      url === LIST_URL
        ? Response.json({ items: [listItem(uuid(1), "washerOperatingState")], _links: { next: { href: `${LIST_URL}?page=1` } } })
        : Response.json({ items: [listItem(uuid(2), "dryerOperatingState")], _links: { next: { href: "https://evil.example/steal" } } }),
    );

    await expect(discoverMachines(TOKEN)).rejects.toMatchObject({ status: 502 });

    for (const [url] of fetch.mock.calls) expect(String(url)).toMatch(/^https:\/\/api\.smartthings\.com\/v1\/devices/);
  });
});
