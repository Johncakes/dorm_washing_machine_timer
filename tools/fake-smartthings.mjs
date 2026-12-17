#!/usr/bin/env node
// A pretend SmartThings devices API for trying the app without real machines.
// Serves 16 washers and dryers (다산 and 율곡, four of each) that keep running
// cycles on a loop, so the dashboard and history fill with believable data.
//
//   npm run fake-smartthings            # listens on 127.0.0.1:3999
//   LAUNDRY_ST_API_BASE=http://127.0.0.1:3999/v1/devices npm run dev
//
// Then add an account in /admin with 임시 토큰 연결 and any token of 20+ letters,
// e.g. fake-token-fake-token.
// The app only reads LAUNDRY_ST_API_BASE outside production builds.

import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_ST_PORT ?? 3999);
const MINUTE = 60_000;

const machines = [];

for (const [a, area] of ["다산", "율곡"].entries())
  for (const [k, kind] of ["washer", "dryer"].entries())
    for (let n = 1; n <= 4; n++) {
      const i = machines.length;
      machines.push({
        deviceId: `00000000-0000-4000-8000-${String(a * 100 + k * 10 + n).padStart(12, "0")}`,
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

const capability = (kind) => (kind === "washer" ? "samsungce.washerOperatingState" : "samsungce.dryerOperatingState");

/** Where a machine is in its loop right now. */
function stateOf(machine, now = Date.now()) {
  const minute = Math.floor(now / MINUTE);
  const t = (minute + machine.offset) % machine.period;
  const loopStart = (minute - t) * MINUTE;
  const iso = (ms) => new Date(ms).toISOString();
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
function mainStatus(machine) {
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

const health = (machine) => ({ state: machine.offline ? "OFFLINE" : "ONLINE" });

function listItem(machine, withStatus) {
  const main = mainStatus(machine);
  const capabilities = Object.keys(main).map((id) => (withStatus ? { id, status: main[id] } : { id }));

  return {
    deviceId: machine.deviceId,
    label: machine.label,
    ...(withStatus && { healthState: health(machine) }),
    components: [{ id: "main", capabilities }],
  };
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");

  const send = (status, body) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };

  if (!request.headers.authorization?.startsWith("Bearer ")) return send(401, { error: "no token" });

  if (url.pathname === "/v1/devices") {
    const withStatus = url.searchParams.get("includeStatus") === "true";

    return send(200, { items: machines.map((m) => listItem(m, withStatus)), _links: {} });
  }

  const match = url.pathname.match(/^\/v1\/devices\/([0-9a-f-]+)\/(status|health)$/);
  const machine = match && machines.find((m) => m.deviceId === match[1]);

  if (!machine) return send(404, { error: "not found" });

  return send(200, match[2] === "health" ? health(machine) : { components: { main: mainStatus(machine) } });
});

server.listen(PORT, "127.0.0.1", () =>
  console.log(`Fake SmartThings on http://127.0.0.1:${PORT}/v1/devices (${machines.length} machines)`),
);
