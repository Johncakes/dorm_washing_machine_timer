/** Pure display helpers for the dashboard. No React, so they are easy to test. */
import type { Machine, MachineKind, MachineStatus } from "./types";

export const STATUS_LABELS: Record<MachineStatus, string> = {
  running: "사용 중",
  ready: "비어 있음",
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

/** Elapsed share of the cycle (0–1) from the reported progress, or null if unknown. */
export function elapsedFraction(m: Machine): number | null {
  if (m.progress == null || !Number.isFinite(m.progress)) return null;

  return Math.min(1, Math.max(0, m.progress / 100));
}

/** "14:32" in Korea time. */
export function clockTime(date: Date): string {
  return date.toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour12: false, hour: "2-digit", minute: "2-digit" });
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

/** "방금", "10초 전", "3분 전". */
export function relativeTime(iso: string | null, now: number): string | null {
  const then = Date.parse(iso ?? "");

  if (Number.isNaN(then)) return null;

  const seconds = Math.max(0, Math.round((now - then) / 1000));

  if (seconds < 5) return "방금";

  if (seconds < 60) return `${seconds}초 전`;

  return `${Math.floor(seconds / 60)}분 전`;
}

/** One-line answer for an area: how many machines of each kind are free right now. */
export function areaSummary(machines: Record<MachineKind, Machine[]>): string {
  const all = [...machines.washer, ...machines.dryer];

  if (all.every((m) => m.status === "unknown")) return STATUS_LABELS.unknown;

  const free = (kind: MachineKind) => machines[kind].filter((m) => m.status === "ready").length;
  const washers = free("washer");
  const dryers = free("dryer");

  if (washers + dryers === 0) return "모두 사용 중이에요";

  return `세탁기 ${washers} · 건조기 ${dryers} 비어 있어요`;
}

/** Full description for screen readers and the hover tooltip. */
export function machineLabel(m: Machine, kind: MachineKind): string {
  const parts = [`${KIND_LABELS[kind]} ${m.id}번`, STATUS_LABELS[m.status]];

  if (isTimed(m)) parts.push(`${m.remaining}분 남음`);

  const finish = finishTime(m);

  if (finish) parts.push(`${finish} 종료 예정`);

  if (m.course && m.live && m.status === "running") parts.push(m.course);

  return parts.join(", ");
}
