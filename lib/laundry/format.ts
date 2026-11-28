/** Pure display helpers for the dashboard. No React, so they are easy to test. */
import { phaseLabel } from "./log-format";
import type { CycleEvent, Machine, MachineKind, MachineStatus } from "./types";

export const STATUS_LABELS: Record<MachineStatus, string> = {
  running: "사용 중",
  ready: "사용 가능",
  paused: "일시정지",
  unavailable: "확인 필요",
  unknown: "연결 안 됨",
  error: "확인 필요",
  offline: "확인 필요",
};

export const KIND_LABELS: Record<MachineKind, string> = { washer: "세탁기", dryer: "건조기" };

/** At or under this many minutes left, a running machine is shown as finishing soon. */
export const SOON_MINUTES = 5;

/** True when there is a real remaining time to show. */
export function isTimed(m: Machine): m is Machine & { remaining: number } {
  return (m.status === "running" || m.status === "paused") && m.remaining != null && Number.isFinite(m.remaining);
}

export const isSoon = (m: Machine) => m.status === "running" && isTimed(m) && m.remaining <= SOON_MINUTES;

export const isProblem = (m: Machine) => m.status === "offline" || m.status === "unavailable" || m.status === "error";

/** The status bubble's colour: free (green), busy (blue, running or paused), or problem (red). None for unconnected. */
export type StatusTone = "free" | "busy" | "problem";

export function statusTone(m: Machine): StatusTone | null {
  if (m.status === "ready") return "free";

  if (m.status === "running" || m.status === "paused") return "busy";

  return isProblem(m) ? "problem" : null;
}

/** Elapsed share of the cycle (0–1) from the reported progress, or null if unknown. */
export function elapsedFraction(m: Machine): number | null {
  if (m.progress == null || !Number.isFinite(m.progress)) return null;

  return Math.min(1, Math.max(0, m.progress / 100));
}

/** "14:32" in Korea time. */
export function clockTime(date: Date): string {
  return date.toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour12: false, hour: "2-digit", minute: "2-digit" });
}

/** "+8분 추가" while a running or paused cycle has gained time, else null. */
export function extensionLabel(m: Machine): string | null {
  if ((m.status !== "running" && m.status !== "paused") || !m.extendedMinutes || m.extendedMinutes <= 0) return null;

  return `+${m.extendedMinutes}분 추가`;
}

/** When a running machine should finish: its last check plus the minutes it reported. */
export function finishTime(m: Machine): string | null {
  if (m.status !== "running" || !isTimed(m)) return null;

  const checked = Date.parse(m.checkedAt ?? "");

  return Number.isNaN(checked) ? null : clockTime(new Date(checked + m.remaining * 60_000));
}

/** The short word at the bottom of a card. */
export function statusWord(m: Machine): string | null {
  if (m.status === "unknown") return null;

  if (isSoon(m)) return "곧 끝나요";

  if (m.status === "running") {
    const finish = finishTime(m);

    return finish ? `${finish} 종료` : STATUS_LABELS.running;
  }

  return STATUS_LABELS[m.status];
}

/** Full description for screen readers and the hover tooltip. */
export function machineLabel(m: Machine, kind: MachineKind): string {
  const parts = [`${KIND_LABELS[kind]} ${m.id}번`, STATUS_LABELS[m.status]];

  if (isTimed(m)) parts.push(`${m.remaining}분 남음`);

  const finish = finishTime(m);

  if (finish) parts.push(`${finish} 종료 예정`);

  const extension = extensionLabel(m);

  if (extension) parts.push(extension);

  if (m.course && m.live && m.status === "running") parts.push(m.course);

  return parts.join(", ");
}

/** How long before the token's latest expiry the banner starts warning. */
export const TOKEN_WARNING_MINUTES = 60;

/**
 * The token banner's text, or null when there is nothing to warn about. The server
 * only knows when the token was connected, so `expiresBy` is the latest it can last.
 */
export function tokenWarning(expiresBy: string | null, now: number): string | null {
  if (expiresBy === null) return "SmartThings 토큰이 연결되지 않았어요";

  const end = Date.parse(expiresBy);

  if (Number.isNaN(end)) return null;

  if (end <= now) return "SmartThings 토큰이 만료됐어요";

  if (end - now <= TOKEN_WARNING_MINUTES * 60_000) return `SmartThings 토큰이 늦어도 ${clockTime(new Date(end))}에 만료돼요`;

  return null;
}

/** How long after a use ends a free card still shows when it ran. */
export const CARD_RECENT_HOURS = 6;

/** A change after the start, as a card line says it: "건조", "일시정지", "+8분". */
function shortChange(event: CycleEvent): string {
  switch (event.kind) {
    case "phase":
      return phaseLabel(event.phase);
    case "pause":
      return "일시정지";
    case "resume":
      return "다시 시작";
    case "extend":
      return `+${event.minutes ?? 0}분`;
    case "offline":
      return "오프라인";
    case "online":
      return "다시 온라인";
    default:
      return "";
  }
}

/**
 * The small timeline at the bottom of a card, oldest first, e.g.
 * ["16:24 시작", "16:28 건조", "18:24 종료"] while running, or
 * ["16:24 시작", "17:45 완료"] on a free machine that was used in the last few hours.
 */
export function cardLines(m: Machine, now: number): string[] {
  const cycle = m.lastCycle ?? null;
  const time = (iso: string) => clockTime(new Date(iso));

  if (m.status === "running" || m.status === "paused") {
    const lines: string[] = [];

    if (cycle && cycle.endedAt === null) {
      lines.push(`${time(cycle.startedAt)} 시작`);

      if (cycle.latest) lines.push(`${time(cycle.latest.at)} ${shortChange(cycle.latest)}`);
    }

    const finish = finishTime(m);

    if (isSoon(m)) lines.push("곧 끝나요");
    else if (finish) lines.push(`${finish} 종료`);
    else if (lines.length === 0) lines.push(STATUS_LABELS[m.status]);

    return lines;
  }

  if (m.status === "ready" && cycle?.endedAt && now - Date.parse(cycle.endedAt) <= CARD_RECENT_HOURS * 3600_000)
    return [`${time(cycle.startedAt)} 시작`, `${time(cycle.endedAt)} ${cycle.outcome === "stopped" ? "중간 정지" : "완료"}`];

  return [];
}
