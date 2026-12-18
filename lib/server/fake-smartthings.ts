import "server-only";
import type { AdminSlot } from "@/lib/laundry/types";

/**
 * Pretend SmartThings devices for trying the app on a dev machine: the token
 * "1234" (see `isDemoToken`) reads these instead of calling Samsung. 16 washers
 * and dryers (다산 and 율곡, five of each) loop through cycles, one is always
 * off line and one sits idle with its door open. Never used in production builds.
 */

export const DEMO_TOKEN = "1234";

const MINUTE = 60_000;

interface FakeMachine {
  deviceId: string;
  area: string;
  number: number;
  label: string;
  kind: "washer" | "dryer";
  run: number;
  period: number;
  offset: number;
  offline: boolean;
  idle: boolean;
}

const machines: FakeMachine[] = [];

for (const [a, area] of ["다산", "율곡"].entries())
  for (const [k, kind] of (["washer", "dryer"] as const).entries())
    for (let n = 1; n <= 5; n++) {
      const i = machines.length;
      machines.push({
        deviceId: `00000000-0000-4000-8000-${String(a * 100 + k * 10 + n).padStart(12, "0")}`,
        area,
        number: n,
        label: `${area} ${kind === "washer" ? "세탁기" : "건조기"} ${n}`,
        kind,
        // Washers run 45 minutes in a 75-minute loop, dryers 60 in 95; each starts at its own offset.
        run: kind === "washer" ? 45 : 60,
        period: kind === "washer" ? 75 : 95,
        offset: (i * 23) % 90,
        // One machine is always off line, one is always idle with its door open.
        offline: i === 6,
        idle: i === 11,
      });
    }

const capability = (kind: FakeMachine["kind"]) => (kind === "washer" ? "samsungce.washerOperatingState" : "samsungce.dryerOperatingState");

/** Where a machine is in its loop right now. */
function stateOf(machine: FakeMachine, now = Date.now()) {
  const minute = Math.floor(now / MINUTE);
  const t = (minute + machine.offset) % machine.period;
  const loopStart = (minute - t) * MINUTE;
  const iso = (ms: number) => new Date(ms).toISOString();
  const stamp = iso(minute * MINUTE);

  if (machine.idle || t >= machine.run) {
    const stoppedAt = machine.idle ? iso(now - 6 * 60 * MINUTE) : iso(loopStart + machine.run * MINUTE);
    const doorOpen = machine.idle || t >= machine.run + 10;

    return {
      operatingState: { value: "ready", timestamp: stoppedAt },
      remainingTime: { value: 0, unit: "min", timestamp: stoppedAt },
      operationTime: { value: machine.run, unit: "min", timestamp: stoppedAt },
      progress: { value: 100, unit: "%", timestamp: stoppedAt },
      phase: "none",
      power: 0,
      door: { value: doorOpen ? "open" : "closed", timestamp: doorOpen ? iso(loopStart + (machine.run + 10) * MINUTE) : stoppedAt },
    };
  }

  const third = machine.run / 3;
  const phase = machine.kind === "washer" ? (t < third ? "wash" : t < 2 * third ? "rinse" : "spin") : t < 2 * third ? "drying" : "cooling";

  return {
    operatingState: { value: "running", timestamp: iso(loopStart) },
    remainingTime: { value: machine.run - t, unit: "min", timestamp: stamp },
    operationTime: { value: machine.run, unit: "min", timestamp: iso(loopStart) },
    progress: { value: Math.round((t / machine.run) * 100), unit: "%", timestamp: stamp },
    phase,
    power: 350,
    door: { value: "closed", timestamp: iso(loopStart) },
  };
}

/** `components.main` of `GET /devices/{id}/status`. */
function mainStatus(machine: FakeMachine) {
  const s = stateOf(machine);
  const jobKey = machine.kind === "washer" ? "washerJobState" : "dryerJobState";

  return {
    [capability(machine.kind)]: {
      operatingState: s.operatingState,
      remainingTime: s.remainingTime,
      operationTime: s.operationTime,
      progress: s.progress,
      [jobKey]: { value: s.phase, timestamp: s.operatingState.timestamp },
    },
    powerConsumptionReport: { powerConsumption: { value: { power: s.power }, timestamp: s.remainingTime.timestamp } },
    "samsungce.doorState": { doorState: s.door },
  };
}

const health = (machine: FakeMachine) => ({ state: machine.offline ? "OFFLINE" : "ONLINE" });

function listItem(machine: FakeMachine, withStatus: boolean) {
  const main = mainStatus(machine);
  const capabilities = Object.entries(main).map(([id, status]) => (withStatus ? { id, status } : { id }));

  return {
    deviceId: machine.deviceId,
    label: machine.label,
    ...(withStatus && { healthState: health(machine) }),
    components: [{ id: "main", capabilities }],
  };
}

/** `PUT /devices/{id}` with a new label. False for a device that doesn't exist. */
export function relabelFakeMachine(deviceId: string, label: string): boolean {
  const machine = machines.find((m) => m.deviceId === deviceId);

  if (!machine) return false;

  machine.label = label;

  return true;
}

/**
 * The JSON Samsung would send for a devices API request, given the part of the
 * URL after `/v1/devices`; null for a device that doesn't exist.
 */
export function fakeDevicesResponse(rest: string) {
  const url = new URL(rest || "/", "http://fake");

  if (url.pathname === "/") {
    const withStatus = url.searchParams.get("includeStatus") === "true";

    return { items: machines.map((m) => listItem(m, withStatus)), _links: {} };
  }

  const match = url.pathname.match(/^\/([0-9a-f-]+)\/(status|health)$/);
  const machine = match && machines.find((m) => m.deviceId === match[1]);

  if (!match || !machine) return null;

  return match[2] === "health" ? health(machine) : { components: { main: mainStatus(machine) } };
}

/** Every slot linked to the pretend machine of its area, kind and number; slots without one are left unlinked. */
export function demoLayout(layout: readonly AdminSlot[]): AdminSlot[] {
  return layout.map((slot) => ({
    ...slot,
    deviceId: machines.find((m) => m.area === slot.area && m.kind === slot.kind && String(m.number) === slot.name)?.deviceId ?? null,
  }));
}
