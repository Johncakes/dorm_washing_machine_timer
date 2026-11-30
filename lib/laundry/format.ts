/** Pure display helpers for the dashboard. No React, so they are easy to test. */
import { formatClock } from "./clock";
import type { DoorState, Machine, MachineKind, MachineStatus } from "./types";

export const STATUS_LABELS: Record<MachineStatus, string> = {
  running: "사용 중",
  ready: "사용 가능",
  paused: "일시정지",
  unavailable: "확인 필요",
  unknown: "연결 안 됨",
  error: "확인 필요",
  offline: "확인 필요",
  disconnected: "연결 끊김",
};

export const KIND_LABELS: Record<MachineKind, string> = { washer: "세탁기", dryer: "건조기" };

const DOOR_LABELS: Record<DoorState, string> = { open: "열림", closed: "닫힘" };

/** "열림" / "닫힘", or null when the machine has no door reading. */
export function doorLabel(m: Machine): string | null {
  return m.door ? DOOR_LABELS[m.door] : null;
}

/** True when the machine stopped and its door has not opened since. */
export const laundryLikelyInside = (m: Machine) => m.status === "ready" && m.unopenedSinceStop === true;

const LOAD_WORDS: Record<MachineKind, string> = { washer: "세탁물", dryer: "건조물" };

/** What the door reading says about the load, for the detail pop-up, or null when there is nothing to add. */
export function doorNote(m: Machine, kind: MachineKind): string | null {
  if (m.status !== "ready") return null;

  if (laundryLikelyInside(m)) return `작동이 끝난 뒤 문이 한 번도 열리지 않았어요. ${LOAD_WORDS[kind]}이 아직 안에 있을 가능성이 높아요.`;

  if (m.door === "open") return `문이 열려 있어요. ${LOAD_WORDS[kind]}을 꺼내는 중이거나 이미 꺼냈을 수 있어요.`;

  return null;
}

/** At or under this many minutes left, a running machine is shown as finishing soon. */
export const SOON_MINUTES = 5;

/** True when there is a real remaining time to show. */
export function isTimed(m: Machine): m is Machine & { remaining: number } {
  return (m.status === "running" || m.status === "paused") && m.remaining != null && Number.isFinite(m.remaining);
}

export const isSoon = (m: Machine) => m.status === "running" && isTimed(m) && m.remaining <= SOON_MINUTES;

/** Anything we can't read counts as a problem, including machines that were never connected. */
export const isProblem = (m: Machine) =>
  m.status === "offline" || m.status === "unavailable" || m.status === "error" || m.status === "disconnected" || m.status === "unknown";

/** The status bubble's colour: free (green), busy (blue, running or paused), or problem (red). */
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

/** "2:32 PM" (or "14:32" with the 24-hour setting) in Korea time. */
export function clockTime(date: Date): string {
  return formatClock(date);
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

/** The short word at the bottom of a card. With `kind`, a machine left full says so. */
export function statusWord(m: Machine, kind?: MachineKind): string | null {
  if (kind && laundryLikelyInside(m)) return `${LOAD_WORDS[kind]} 있음`;

  if (m.status === "running") {
    const finish = finishTime(m);

    return finish ? `${finish} 완료` : STATUS_LABELS.running;
  }

  return STATUS_LABELS[m.status];
}

/** Full description for screen readers and the hover tooltip. */
/** Shown instead of the status while an admin has a machine under maintenance. */
export const MAINTENANCE_LABEL = "점검 중";

/** "세탁기 3번" (or "세탁기 A" for a named machine). */
export function machineTitle(m: Machine, kind: MachineKind): string {
  const name = m.name ?? String(m.id);

  return `${KIND_LABELS[kind]} ${name}${/^\d+$/.test(name) ? "번" : ""}`;
}

export function machineLabel(m: Machine, kind: MachineKind): string {
  const title = machineTitle(m, kind);

  if (m.maintenance) return `${title}, ${MAINTENANCE_LABEL}`;

  const parts = [title, STATUS_LABELS[m.status]];

  if (isTimed(m)) parts.push(`${m.remaining}분 남음`);

  const finish = finishTime(m);

  if (finish) parts.push(`${finish} 완료 예상`);

  const extension = extensionLabel(m);

  if (extension) parts.push(extension);

  if (m.course && m.live && m.status === "running") parts.push(m.course);

  if (laundryLikelyInside(m)) parts.push(`${LOAD_WORDS[kind]} 남아 있음`);

  const door = doorLabel(m);

  if (door) parts.push(`문 ${door}`);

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
