/** Display helpers for the admin usage log. No React, so they are easy to test. */
import { formatClock, formatDateClock } from "./clock";
import type { CYCLE_OUTCOMES } from "./schemas";
import type { Cycle, CycleEvent } from "./types";

/** "11/28 6:22 PM" (or "11/28 18:22" with the 24-hour setting) in Korea time. */
export function dateTime(iso: string): string {
  const date = new Date(iso);

  return Number.isNaN(date.getTime()) ? "" : formatDateClock(date);
}

/** "6:22 PM" (or "18:22") in Korea time. */
export function timeOnly(iso: string): string {
  const date = new Date(iso);

  return Number.isNaN(date.getTime()) ? "" : formatClock(date);
}

/** Whole minutes from `from` to `to`, or null if either is missing. */
export function minutesBetween(from: string, to: string | null): number | null {
  if (to === null) return null;

  const minutes = Math.round((Date.parse(to) - Date.parse(from)) / 60_000);

  return Number.isFinite(minutes) ? Math.max(0, minutes) : null;
}

/** "1시간 6분", "42분". */
export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  if (hours === 0) return `${rest}분`;

  return rest === 0 ? `${hours}시간` : `${hours}시간 ${rest}분`;
}

export const OUTCOME_LABELS: Record<(typeof CYCLE_OUTCOMES)[number], string> = {
  running: "진행 중",
  paused: "일시정지",
  completed: "완료",
  stopped: "중간 정지",
};

const PHASE_LABELS = new Map([
  ["drumCleaning", "통세척"],
  ["weightSensing", "무게 감지"],
  ["soilLevelSensing", "오염도 감지"],
  ["wash", "세탁"],
  ["washing", "세탁"],
  ["aIWash", "AI 세탁"],
  ["rinse", "헹굼"],
  ["rinsing", "헹굼"],
  ["aIRinse", "AI 헹굼"],
  ["spin", "탈수"],
  ["spinning", "탈수"],
  ["drying", "건조"],
  ["aIDrying", "AI 건조"],
  ["cooling", "냉각"],
  ["wrinklePrevent", "구김 방지"],
]);

/** How a change is coloured: blue in use, green done or free, red stopped or broken, grey otherwise. */
export type ChangeTone = "busy" | "free" | "problem" | "plain";

/** One line of the change log: what happened, a detail, and its colour. */
export interface ChangeText {
  label: string;
  detail: string | null;
  tone: ChangeTone;
}

const joined = (...parts: (string | null)[]) => parts.filter((part) => part !== null).join(" · ") || null;

const lengthOf = (cycle: Cycle, at: string) => {
  const minutes = minutesBetween(cycle.startedAt, at);

  return minutes === null ? null : duration(minutes);
};

/**
 * Describes one change in a cycle. "완료" is when the machine said it finished,
 * "사용 가능" when it went back to ready afterwards; a cycle that ended at
 * ready with nothing left but no finish signal says "완료" there.
 */
export function changeText(event: CycleEvent, cycle: Cycle): ChangeText {
  switch (event.kind) {
    case "start":
      return {
        label: "시작",
        detail: joined(cycle.course === null ? null : `코스 ${cycle.course}`, cycle.startedBeforeLog ? "기록 전부터 사용 중" : null),
        tone: "busy",
      };
    case "pause":
      return { label: "일시정지", detail: null, tone: "plain" };
    case "resume":
      return { label: "다시 시작", detail: null, tone: "busy" };
    case "extend":
      return { label: `+${event.minutes ?? 0}분 연장`, detail: null, tone: "busy" };
    case "phase":
      return { label: PHASE_LABELS.get(event.phase ?? "") ?? event.phase ?? "단계 변경", detail: null, tone: "plain" };
    case "finish":
      return { label: "완료", detail: lengthOf(cycle, event.at), tone: "free" };
    case "stop":
      return {
        label: "중간 정지",
        detail: joined(
          event.minutes === null ? null : `${event.minutes}분 남음`,
          cycle.progress === null ? null : `${cycle.progress}% 진행`,
        ),
        tone: "problem",
      };
    case "end":
      return cycle.finishedAt === null
        ? { label: "완료", detail: lengthOf(cycle, event.at), tone: "free" }
        : { label: "사용 가능", detail: null, tone: "plain" };
    case "offline":
      return { label: "오프라인", detail: null, tone: "problem" };
    case "online":
      return { label: "다시 온라인", detail: null, tone: "plain" };
  }
}

/** One machine's use in the log window, for its row in the per-machine list. */
export interface MachineUse {
  /** Cycles that started in the window (or are still going). */
  uses: number;
  /** When the most recent cycle started, or null. */
  lastStartedAt: string | null;
  /** A cycle is still going (running or paused). */
  inUse: boolean;
}

export function machineUse(cycles: readonly Cycle[], machine: { kind: string; id: number }): MachineUse {
  const own = cycles.filter((cycle) => cycle.kind === machine.kind && cycle.id === machine.id);
  const latest = own.reduce<Cycle | null>((best, cycle) => (best === null || cycle.startedAt > best.startedAt ? cycle : best), null);

  return {
    uses: own.length,
    lastStartedAt: latest?.startedAt ?? null,
    inUse: own.some((cycle) => cycle.outcome === "running" || cycle.outcome === "paused"),
  };
}

/** One line of the change log: a change in a cycle. */
export interface LogEntry {
  at: string;
  cycle: Cycle;
  event: CycleEvent;
}

/** Every change of every given cycle, newest first. Changes at the same moment keep their order, latest first. */
export function logEntries(cycles: readonly Cycle[]): LogEntry[] {
  return cycles
    .flatMap((cycle) => cycle.events.map((event): LogEntry => ({ at: event.at, cycle, event })))
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => b.entry.at.localeCompare(a.entry.at) || b.order - a.order)
    .map(({ entry }) => entry);
}

/** "11월 28일 (토)" in Korea time. */
export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short" });
}

/** Items grouped by the Korea-time day of `at`, keeping their order. */
function groupByDay<T>(items: readonly T[], at: (item: T) => string): { day: string; items: T[] }[] {
  const days: { day: string; items: T[] }[] = [];

  for (const item of items) {
    const day = dayLabel(at(item));
    const last = days.at(-1);

    if (last?.day === day) last.items.push(item);
    else days.push({ day, items: [item] });
  }

  return days;
}

/** Entries grouped by Korea-time day, keeping their order. */
export function byDay(entries: readonly LogEntry[]): { day: string; entries: LogEntry[] }[] {
  return groupByDay(entries, (entry) => entry.at).map(({ day, items }) => ({ day, entries: items }));
}

/**
 * Uses grouped by the Korea-time day they started, keeping their order. A use
 * that runs past midnight stays under the day it started.
 */
export function usesByDay(cycles: readonly Cycle[]): { day: string; cycles: Cycle[] }[] {
  return groupByDay(cycles, (cycle) => cycle.startedAt).map(({ day, items }) => ({ day, cycles: items }));
}

/** A machine's use going on now, if any, and the finished ones before it, newest first. */
export interface UseSplit {
  current: Cycle | null;
  previous: Cycle[];
}

/**
 * Splits a machine's recent cycles (newest first) into the use going on now and
 * the finished ones. Only a machine that is running or paused has a current
 * use; a cycle that finished but never went back to ready counts as previous.
 */
export function splitUses(status: string, cycles: readonly Cycle[]): UseSplit {
  const busy = status === "running" || status === "paused";
  const [first] = cycles;
  const current = busy && first && first.endedAt === null && first.outcome !== "completed" ? first : null;
  const previous = cycles.filter((cycle) => cycle !== current && (cycle.endedAt ?? cycle.finishedAt) !== null);

  return { current, previous };
}
