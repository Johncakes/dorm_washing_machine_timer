import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { MachineKindSchema, OUTAGE_REASONS } from "@/lib/laundry/schemas";
import type { Cycle, CycleEvent, LastCycle, MachineKind, Outage } from "@/lib/laundry/types";
import { HEALTH } from "./recorder";

/**
 * Turns the raw attribute change log into cycles: one row per use of a machine,
 * from the moment it starts running until it goes back to ready.
 *
 * Signals, per machine:
 * - operating state (running / paused / ready). The newer `samsungce.*OperatingState`
 *   capability wins; the older `machineState` (run / pause / stop) is used only
 *   for machines that never report the newer one.
 * - job phase (wash, rinse, spin, drying, cooling, finished …)
 * - remaining time: a jump up of more than a minute is an extension
 * - progress, and the course code
 * - device health (offline / online)
 *
 * A cycle that goes back to ready without finishing is "stopped" (stopped midway).
 */

/** One logged change, as stored. `value` is JSON text. */
export interface ChangeRow {
  capability: string;
  attribute: string;
  value: string;
  samsungAt: string | null;
  observedAt: string;
}

const MODERN_STATE = new Set(["samsungce.washerOperatingState", "samsungce.dryerOperatingState"]);
const LEGACY_STATE = new Set(["washerOperatingState", "dryerOperatingState"]);

/** Washers report both a phase (wash, rinse) and a job state (aIWash, aIRinse); the phase wins when there is one. */
const PHASE_ATTRIBUTES = new Set(["washerJobPhase", "dryerJobPhase"]);
const JOB_STATE_ATTRIBUTES = new Set(["washerJobState", "dryerJobState"]);
const COURSE_ATTRIBUTES = new Set(["washerCycle", "dryerCycle"]);
const FINISHED_PHASES = new Set(["finish", "finished"]);
const IDLE_PHASES = new Set(["none"]);

type State = "running" | "paused" | "ready";

const LEGACY_TO_STATE = new Map<string, State>([
  ["run", "running"],
  ["pause", "paused"],
  ["stop", "ready"],
  ["idle", "ready"],
]);

const MODERN_TO_STATE = new Map<string, State>([
  ["running", "running"],
  ["paused", "paused"],
  ["ready", "ready"],
]);

const JsonText = z.string().transform((text, ctx) => {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    ctx.addIssue({ code: "custom", message: "not JSON" });

    return z.NEVER;
  }
});

const asText = (value: string) => z.string().catch("").parse(JsonText.catch("").parse(value));
const asNumber = (value: string) => z.number().nullable().catch(null).parse(JsonText.catch(null).parse(value));

/** "Table_02_Course_69" → "69". */
const courseCode = (value: string) => asText(value).match(/Course_(\w+)$/)?.[1] ?? null;

/** When the change happened: Samsung's own timestamp when it has one, else when the poller saw it. */
const timeOf = (row: ChangeRow) => row.samsungAt ?? row.observedAt;

/**
 * Rows grouped by the poll that saw them, in order. Within one poll, Samsung's
 * timestamps order the starting values.
 */
function polls(rows: readonly ChangeRow[]): ChangeRow[][] {
  const sorted = [...rows].sort((a, b) => a.observedAt.localeCompare(b.observedAt) || timeOf(a).localeCompare(timeOf(b)));

  return [...Map.groupBy(sorted, (row) => row.observedAt).values()];
}

interface OpenCycle {
  startedAt: string;
  startedBeforeLog: boolean;
  finishedAt: string | null;
  course: string | null;
  extendedMinutes: number;
  progress: number | null;
  remaining: number | null;
  events: CycleEvent[];
}

const event = (at: string, kind: CycleEvent["kind"], extra: Partial<Pick<CycleEvent, "phase" | "minutes">> = {}): CycleEvent => ({
  at,
  kind,
  phase: extra.phase ?? null,
  minutes: extra.minutes ?? null,
});

/**
 * Every cycle of one machine, oldest first.
 *
 * Each poll is applied as a whole: its other fields first, then the state change,
 * because Samsung reports the end of a cycle and its final values together. In the
 * poll that ends a cycle, the remaining time may already be reset to the next
 * course, so a jump there is not an extension and progress never goes down.
 */
export function cyclesFor(machine: { kind: MachineKind; id: number }, rows: readonly ChangeRow[]): Cycle[] {
  const useModern = rows.some((row) => MODERN_STATE.has(row.capability) && row.attribute === "operatingState");
  const stateCapabilities = useModern ? MODERN_STATE : LEGACY_STATE;
  const stateAttribute = useModern ? "operatingState" : "machineState";
  const toState = useModern ? MODERN_TO_STATE : LEGACY_TO_STATE;
  const isState = (row: ChangeRow) => row.attribute === stateAttribute && stateCapabilities.has(row.capability);
  const phaseAttributes = rows.some((row) => PHASE_ATTRIBUTES.has(row.attribute)) ? PHASE_ATTRIBUTES : JOB_STATE_ATTRIBUTES;

  const cycles: Cycle[] = [];
  let open: OpenCycle | null = null;
  let state: State | null = null;
  let phase: string | null = null;
  let course: string | null = null;
  let remaining: number | null = null;
  let progress: number | null = null;
  /** When the phase and progress last changed, per Samsung. */
  let phaseAt: string | null = null;
  let progressAt: string | null = null;

  const markFinished = (cycle: OpenCycle, at: string) => {
    if (cycle.finishedAt !== null) return;

    cycle.finishedAt = at;
    cycle.events.push(event(at, "finish"));
  };

  const close = (cycle: OpenCycle, endedAt: string | null, outcome: Cycle["outcome"]) => {
    cycles.push({
      ...machine,
      startedAt: cycle.startedAt,
      startedBeforeLog: cycle.startedBeforeLog,
      endedAt,
      finishedAt: cycle.finishedAt,
      outcome,
      course: cycle.course,
      extendedMinutes: cycle.extendedMinutes,
      progress: cycle.progress,
      events: cycle.events,
    });
  };

  for (const poll of polls(rows)) {
    const stateRows = poll.filter(isState);
    const nextState = stateRows.map((row) => toState.get(asText(row.value))).findLast((value) => value !== undefined);
    const closing = open !== null && nextState === "ready" && state !== "ready";

    /** The lowest remaining time seen in the cycle's last readings: a minute or less means it ran to the end. */
    let lowestRemaining = open?.remaining ?? null;

    for (const row of poll) {
      if (isState(row)) continue;

      const at = timeOf(row);

      if (phaseAttributes.has(row.attribute)) {
        const next = asText(row.value);

        if (!next || next === phase) continue;

        phase = next;
        phaseAt = at;

        if (!open || IDLE_PHASES.has(next)) continue;

        if (FINISHED_PHASES.has(next)) markFinished(open, at);
        else open.events.push(event(at, "phase", { phase: next }));
      } else if (row.attribute === "remainingTime" && MODERN_STATE.has(row.capability)) {
        const next = asNumber(row.value);

        if (next === null) continue;

        if (open && !closing && remaining !== null && next > remaining + 1) {
          open.extendedMinutes += next - remaining;
          open.events.push(event(at, "extend", { minutes: next - remaining }));
        }

        remaining = next;
        lowestRemaining = lowestRemaining === null ? next : Math.min(lowestRemaining, next);

        if (open && !closing) open.remaining = next;
      } else if (row.attribute === "progress" && MODERN_STATE.has(row.capability)) {
        const next = asNumber(row.value);

        if (next === null) continue;

        progress = next;
        progressAt = at;

        if (!open) continue;

        open.progress = closing ? Math.max(open.progress ?? 0, next) : next;

        if (next >= 100) markFinished(open, at);
      } else if (COURSE_ATTRIBUTES.has(row.attribute)) {
        course = courseCode(row.value);

        if (open && open.course === null) open.course = course;
      } else if (row.capability === HEALTH.capability && open) {
        const health = asText(row.value);

        if (health === "OFFLINE") open.events.push(event(at, "offline"));
        else if (health === "ONLINE") open.events.push(event(at, "online"));
      }
    }

    if (!nextState || nextState === state) continue;

    const at = timeOf(stateRows.at(-1) ?? poll[0]!); // SAFETY: a poll always has at least one row.

    if (nextState === "ready") {
      if (open) {
        const complete = open.finishedAt !== null || (open.progress ?? 0) >= 100 || (lowestRemaining !== null && lowestRemaining <= 1);

        open.events.push(event(at, complete ? "end" : "stop", { minutes: complete ? null : open.remaining }));
        close(open, at, complete ? "completed" : "stopped");
        open = null;
      }
    } else if (!open) {
      // Running or paused with no cycle yet: a new start, or already going when logging began.
      open = {
        startedAt: at,
        startedBeforeLog: state === null,
        finishedAt: null,
        course,
        extendedMinutes: 0,
        progress,
        remaining,
        events: [event(at, "start")],
      };

      if (phase && !IDLE_PHASES.has(phase) && !FINISHED_PHASES.has(phase)) open.events.push(event(at, "phase", { phase }));

      // Already finished when logging began: Samsung's timestamp says when. On a normal
      // start, a "finished" left over from the previous cycle must not count.
      if (state === null) {
        const finishedAt = [phase && FINISHED_PHASES.has(phase) ? phaseAt : null, (progress ?? 0) >= 100 ? progressAt : null]
          .filter((time) => time !== null)
          .sort()[0];

        if (finishedAt) markFinished(open, finishedAt);
      }

      if (nextState === "paused") open.events.push(event(at, "pause"));
    } else {
      open.events.push(event(at, nextState === "paused" ? "pause" : "resume"));
    }

    state = nextState;
  }

  if (open) close(open, null, state === "paused" ? "paused" : open.finishedAt ? "completed" : "running");

  return cycles;
}

// --- Reading the log --------------------------------------------------------------

const MachineRowSchema = z.object({ device_id: z.string(), kind: MachineKindSchema, number: z.number() });

const ChangeRowSchema = z
  .object({
    device_id: z.string(),
    capability: z.string(),
    attribute: z.string(),
    value: z.string(),
    samsung_at: z.string().nullable(),
    observed_at: z.string(),
  })
  .transform(({ device_id, capability, attribute, value, samsung_at, observed_at }) => ({
    deviceId: device_id,
    row: { capability, attribute, value, samsungAt: samsung_at, observedAt: observed_at },
  }));

const OutageRowSchema = z
  .object({ started_at: z.string(), ended_at: z.string().nullable(), reason: z.enum(OUTAGE_REASONS) })
  .transform(({ started_at, ended_at, reason }): Outage => ({ startedAt: started_at, endedAt: ended_at, reason }));

/** Only the attributes the cycle logic reads, so the scan stays small. */
const CYCLE_ATTRIBUTES = [
  "operatingState",
  "machineState",
  "remainingTime",
  "progress",
  ...PHASE_ATTRIBUTES,
  ...JOB_STATE_ATTRIBUTES,
  ...COURSE_ATTRIBUTES,
  HEALTH.attribute,
];

/**
 * Every machine's cycles that started at or after `since`, or are still going,
 * and the outages that overlap that window. Both newest first.
 */
export interface UsageLog {
  cycles: Cycle[];
  outages: Outage[];
}

export function readUsageLog(db: DatabaseSync, since: string): UsageLog {
  const machines = z.array(MachineRowSchema).parse(db.prepare("SELECT device_id, kind, number FROM machines").all());
  const placeholders = CYCLE_ATTRIBUTES.map(() => "?").join(", ");

  // State before `since` decides whether a cycle was already going, so the whole history is read.
  const changes = z
    .array(ChangeRowSchema)
    .parse(
      db
        .prepare(
          `SELECT device_id, capability, attribute, value, samsung_at, observed_at FROM attribute_changes WHERE attribute IN (${placeholders}) ORDER BY id`,
        )
        .all(...CYCLE_ATTRIBUTES),
    );

  const byDevice = Map.groupBy(changes, (change) => change.deviceId);

  const cycles = machines
    .flatMap((machine) =>
      cyclesFor(
        { kind: machine.kind, id: machine.number },
        (byDevice.get(machine.device_id) ?? []).map((change) => change.row),
      ),
    )
    .filter((cycle) => cycle.startedAt >= since || cycle.endedAt === null)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  const outages = z
    .array(OutageRowSchema)
    .parse(
      db
        .prepare("SELECT started_at, ended_at, reason FROM outages WHERE ended_at IS NULL OR ended_at >= ? ORDER BY started_at DESC")
        .all(since),
    );

  return { cycles, outages };
}

/** Changes that open or close a cycle; the card shows them as its start and end, not as the latest change. */
const BOUNDARY_EVENTS = new Set<CycleEvent["kind"]>(["start", "finish", "stop", "end"]);

/** A cycle as its machine's card shows it. */
export function lastCycleOf(cycle: Cycle): LastCycle {
  return {
    startedAt: cycle.startedAt,
    startedBeforeLog: cycle.startedBeforeLog,
    latest: cycle.events.findLast((event) => !BOUNDARY_EVENTS.has(event.kind)) ?? null,
    endedAt: cycle.endedAt ?? cycle.finishedAt,
    outcome: cycle.outcome,
  };
}

/** Each machine's most recent cycle that started at or after `since` (or is still going), keyed by `kind-id`. */
export function lastCycles(db: DatabaseSync, since: string): Map<string, LastCycle> {
  const latest = new Map<string, LastCycle>();

  // readUsageLog lists cycles newest first, so the first one per machine wins.
  for (const cycle of readUsageLog(db, since).cycles) {
    const key = `${cycle.kind}-${cycle.id}`;

    if (!latest.has(key)) latest.set(key, lastCycleOf(cycle));
  }

  return latest;
}
