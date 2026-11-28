/** Display helpers for the admin usage log. No React, so they are easy to test. */
import type { CYCLE_OUTCOMES, OUTAGE_REASONS } from "./schemas";
import type { Cycle, CycleEvent, Outage } from "./types";

/** "11/28 13:52" in Korea time. */
export function dateTime(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) return "";

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";

  return `${part("month")}/${part("day")} ${part("hour")}:${part("minute")}`;
}

/** "13:52" in Korea time. */
export function timeOnly(iso: string): string {
  return dateTime(iso).split(" ")[1] ?? "";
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

export const OUTAGE_LABELS: Record<(typeof OUTAGE_REASONS)[number], string> = {
  no_token: "토큰 없음",
  token_expired: "토큰 만료",
  plan_required: "삼성 이용 조건",
  rate_limited: "요청 제한",
  upstream_error: "삼성 응답 없음",
  server_stopped: "서버 꺼짐",
};

const PHASE_LABELS = new Map([
  ["drumCleaning", "통세척"],
  ["weightSensing", "무게 감지"],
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

/** One line describing a cycle event, e.g. "헹굼", "+8분 연장", "중간에 멈춤 · 23분 남음". */
export function eventLabel(event: CycleEvent): string {
  switch (event.kind) {
    case "start":
      return "시작";
    case "pause":
      return "일시정지";
    case "resume":
      return "다시 시작";
    case "extend":
      return `+${event.minutes ?? 0}분 연장`;
    case "phase":
      return PHASE_LABELS.get(event.phase ?? "") ?? event.phase ?? "단계 변경";
    case "finish":
      return "완료 신호";
    case "stop":
      return event.minutes === null ? "중간에 멈춤" : `중간에 멈춤 · ${event.minutes}분 남음`;
    case "end":
      return "대기 상태로 돌아감";
    case "offline":
      return "오프라인";
    case "online":
      return "다시 온라인";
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

/** A cycle or an outage, merged into one newest-first list. */
export type LogEntry = { type: "cycle"; at: string; cycle: Cycle } | { type: "outage"; at: string; outage: Outage };

export function logEntries(cycles: readonly Cycle[], outages: readonly Outage[]): LogEntry[] {
  return [
    ...cycles.map((cycle): LogEntry => ({ type: "cycle", at: cycle.startedAt, cycle })),
    ...outages.map((outage): LogEntry => ({ type: "outage", at: outage.startedAt, outage })),
  ].sort((a, b) => b.at.localeCompare(a.at));
}
