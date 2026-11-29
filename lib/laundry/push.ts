/** Browser-side helpers for push notifications. No React, so they are easy to test. */
import type { MachineStatus, PushMachine } from "./types";

/**
 * - "checking": not known yet (before the page has loaded in the browser).
 * - "needs-install": an iPhone or iPad in Safari; push only works once the site is added to the home screen.
 * - "unsupported": this browser has no Web Push.
 * - "server-off": the server has no VAPID keys configured.
 */
export type PushSupport = "checking" | "supported" | "needs-install" | "unsupported" | "server-off";

export const machineKey = (machine: PushMachine) => `${machine.kind}-${machine.id}`;

interface BrowserTraits {
  hasPush: boolean;
  userAgent: string;
  maxTouchPoints: number;
}

/** What this browser can do. iPadOS reports a Mac user agent, so touch points tell them apart. */
export function pushSupportOf(traits: BrowserTraits): Exclude<PushSupport, "checking" | "server-off"> {
  if (traits.hasPush) return "supported";

  const ios = /iPhone|iPad|iPod/.test(traits.userAgent) || (/Macintosh/.test(traits.userAgent) && traits.maxTouchPoints > 1);

  return ios ? "needs-install" : "unsupported";
}

export function pushSupport(): Exclude<PushSupport, "checking" | "server-off"> {
  return pushSupportOf({
    hasPush: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
  });
}

/** A base64url VAPID public key as the bytes `pushManager.subscribe` wants. */
export function toKeyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64Url
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(base64Url.length / 4) * 4, "=");

  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));

  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);

  return bytes;
}

/** The detail pop-up's line under the 알림 button, or null when there is nothing to say. */
export function pushHint(support: PushSupport, waiting: boolean, status: MachineStatus): string | null {
  if (support === "needs-install")
    return "iPhone에서는 공유 버튼 → '홈 화면에 추가'로 설치한 뒤, 홈 화면 아이콘으로 열어야 알림을 받을 수 있어요.";

  if (support === "unsupported") return "이 브라우저는 알림을 지원하지 않아요.";

  if (support === "server-off") return null;

  if (waiting) return "시간이 늘어나거나 끝나면 이 기기로 알려 드려요.";

  if (status !== "running" && status !== "paused") return null;

  return "시간이 늘어나거나 작동이 끝나면 알림을 받을 수 있어요.";
}
