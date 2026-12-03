import { beforeEach, describe, expect, it } from "vitest";
import { setHourCycle } from "@/lib/laundry/clock";
import {
  byDay,
  changeText,
  dateTime,
  duration,
  logEntries,
  machineUse,
  minutesBetween,
  splitUses,
  timeOnly,
  usesByDay,
} from "@/lib/laundry/log-format";
import type { Cycle, CycleEvent } from "@/lib/laundry/types";

// These tests write times in 24-hour form; the 12-hour default has its own tests.
beforeEach(() => setHourCycle("24"));

describe("log formatting", () => {
  it("shows Korea time", () => {
    expect(dateTime("2026-11-28T04:37:54Z")).toBe("11/28 13:37");
    expect(timeOnly("2026-11-28T15:05:00Z")).toBe("00:05");
    expect(dateTime("nonsense")).toBe("");
  });

  it("formats durations", () => {
    expect(minutesBetween("2026-11-28T04:00:00Z", "2026-11-28T05:06:20Z")).toBe(66);
    expect(minutesBetween("2026-11-28T04:00:00Z", null)).toBeNull();
    expect(duration(42)).toBe("42분");
    expect(duration(60)).toBe("1시간");
    expect(duration(66)).toBe("1시간 6분");
  });
});

const AT = (minute: number) => new Date(Date.UTC(2026, 10, 28, 7, minute)).toISOString();

const ev = (minute: number, kind: CycleEvent["kind"], extra: Partial<CycleEvent> = {}): CycleEvent => ({
  at: AT(minute),
  kind,
  phase: null,
  minutes: null,
  ...extra,
});

const washer = (events: CycleEvent[], extra: Partial<Cycle> = {}): Cycle => ({
  kind: "washer",
  id: 4,
  startedAt: AT(0),
  startedBeforeLog: false,
  endedAt: null,
  finishedAt: null,
  outcome: "running",
  course: "69",
  extendedMinutes: 0,
  progress: null,
  events,
  ...extra,
});

describe("changeText", () => {
  const text = (event: CycleEvent, cycle = washer([event])) => changeText(event, cycle);

  it("says what changed, with a detail where it helps", () => {
    expect(text(ev(0, "start"))).toEqual({ label: "시작", detail: "코스 69", tone: "busy" });
    expect(text(ev(0, "start"), washer([], { course: null, startedBeforeLog: true }))).toMatchObject({ detail: "기록 전부터 사용 중" });
    expect(text(ev(10, "extend", { minutes: 8 }))).toEqual({ label: "+8분 연장", detail: null, tone: "busy" });
    expect(text(ev(20, "phase", { phase: "rinse" }))).toMatchObject({ label: "헹굼", tone: "plain" });
    expect(text(ev(20, "phase", { phase: "somethingNew" })).label).toBe("somethingNew");
    expect(text(ev(30, "stop", { minutes: 23 }), washer([], { progress: 40 }))).toEqual({
      label: "중간 정지",
      detail: "23분 남음 · 40% 진행",
      tone: "problem",
    });
  });

  it("says 완료 when it finished and 사용 가능 when it went back to ready", () => {
    const finished = washer([], { finishedAt: AT(81) });

    expect(text(ev(81, "finish"), finished)).toEqual({ label: "완료", detail: "1시간 21분", tone: "free" });
    expect(text(ev(82, "end"), finished)).toEqual({ label: "사용 가능", detail: null, tone: "plain" });

    // Ended at ready with nothing left but no finish signal: that line is the 완료.
    expect(text(ev(45, "end"))).toEqual({ label: "완료", detail: "45분", tone: "free" });
  });
});

describe("logEntries", () => {
  it("lists every change newest first, across machines", () => {
    const four = washer([ev(0, "start"), ev(10, "extend", { minutes: 8 }), ev(20, "phase", { phase: "rinse" })]);
    const five = washer([ev(15, "start")], { id: 5 });

    expect(logEntries([four, five]).map((entry) => `${entry.cycle.id}:${entry.event.kind}`)).toEqual([
      "4:phase",
      "5:start",
      "4:extend",
      "4:start",
    ]);
  });

  it("keeps later events first when they share a time", () => {
    const cycle = washer([ev(0, "start"), ev(0, "phase", { phase: "wash" })]);

    expect(logEntries([cycle]).map((entry) => entry.event.kind)).toEqual(["phase", "start"]);
  });

  it("groups lines by Korea-time day", () => {
    const late = washer([ev(0, "start")], { startedAt: "2026-11-28T14:50:00Z" });
    late.events = [
      { at: "2026-11-28T14:50:00Z", kind: "start", phase: null, minutes: null },
      { at: "2026-11-28T15:10:00Z", kind: "finish", phase: null, minutes: null },
    ];

    expect(byDay(logEntries([late])).map((day) => [day.day, day.entries.length])).toEqual([
      ["11월 29일 (일)", 1],
      ["11월 28일 (토)", 1],
    ]);
  });
});

describe("machineUse", () => {
  const cycle = (kind: "washer" | "dryer", id: number, startedAt: string, outcome: Cycle["outcome"]): Cycle => ({
    kind,
    id,
    startedAt,
    startedBeforeLog: false,
    endedAt: null,
    finishedAt: null,
    outcome,
    course: null,
    extendedMinutes: 0,
    progress: null,
    events: [],
  });

  it("counts one machine's uses, its latest start, and whether it is going now", () => {
    const cycles = [
      cycle("washer", 2, "2026-11-28T03:00:00Z", "completed"),
      cycle("washer", 2, "2026-11-28T05:00:00Z", "running"),
      cycle("dryer", 2, "2026-11-28T06:00:00Z", "completed"),
    ];

    expect(machineUse(cycles, { kind: "washer", id: 2 })).toEqual({ uses: 2, lastStartedAt: "2026-11-28T05:00:00Z", inUse: true });
    expect(machineUse(cycles, { kind: "dryer", id: 2 })).toEqual({ uses: 1, lastStartedAt: "2026-11-28T06:00:00Z", inUse: false });
    expect(machineUse(cycles, { kind: "washer", id: 5 })).toEqual({ uses: 0, lastStartedAt: null, inUse: false });
  });
});

describe("splitUses", () => {
  const running = washer([ev(60, "start")], { startedAt: AT(60) });
  const done = washer([ev(0, "start"), ev(45, "finish"), ev(46, "end")], { endedAt: AT(46), finishedAt: AT(45), outcome: "completed" });
  const stuck = washer([ev(70, "start"), ev(90, "finish")], { startedAt: AT(70), finishedAt: AT(90), outcome: "completed" });

  it("takes the open cycle as now and the finished ones as before", () => {
    expect(splitUses("running", [running, done])).toEqual({ current: running, previous: [done] });
  });

  it("has no current use when the machine is free", () => {
    expect(splitUses("ready", [done])).toEqual({ current: null, previous: [done] });
    expect(splitUses("ready", [])).toEqual({ current: null, previous: [] });
  });

  it("counts a finished cycle that never went back to ready as the previous use", () => {
    expect(splitUses("ready", [stuck, done])).toEqual({ current: null, previous: [stuck, done] });
  });
});

describe("usesByDay", () => {
  const use = (startedAt: string, endedAt: string) => washer([], { startedAt, endedAt, outcome: "completed" });

  it("groups uses under the Korea-time day they started, newest first", () => {
    const sunday = use("2026-11-29T03:30:00Z", "2026-11-29T05:07:00Z");
    const saturdayLate = use("2026-11-28T10:00:00Z", "2026-11-28T11:00:00Z");
    const saturdayEarly = use("2026-11-28T01:00:00Z", "2026-11-28T02:00:00Z");

    expect(usesByDay([sunday, saturdayLate, saturdayEarly])).toEqual([
      { day: "11월 29일 (일)", cycles: [sunday] },
      { day: "11월 28일 (토)", cycles: [saturdayLate, saturdayEarly] },
    ]);
  });

  it("keeps a use that runs past midnight under the day it started", () => {
    // 23:40 Saturday to 01:05 Sunday, Korea time.
    const overnight = use("2026-11-28T14:40:00Z", "2026-11-28T16:05:00Z");

    expect(usesByDay([overnight]).map((day) => day.day)).toEqual(["11월 28일 (토)"]);
  });

  it("has no days when there are no uses", () => {
    expect(usesByDay([])).toEqual([]);
  });
});
