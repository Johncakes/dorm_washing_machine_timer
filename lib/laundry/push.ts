/** Browser-side helpers for push notifications. No React, so they are easy to test. */
import type { MachineStatus, PushMachine } from "./types";

/**
 * - "checking": not known yet (before the page has loaded in the browser).
 * - "needs-install": an iPhone or iPad in Safari; push only works once the site is added to the home screen,
 *   so the 알림 button opens a picture guide for that instead.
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

/**
 * What the pop-up's 남은 시간 row offers for a machine that is running or paused:
 * the 알림 toggle, the same toggle opening the install guide (iPhone Safari), a
 * line saying this browser can't do alerts (running machines only), or nothing.
 */
export function alertOffer(support: PushSupport, status: MachineStatus): "toggle" | "install" | "unsupported" | null {
  if (status !== "running" && status !== "paused") return null;

  if (support === "supported") return "toggle";

  if (support === "needs-install") return "install";

  return support === "unsupported" && status === "running" ? "unsupported" : null;
}

/**
 * The bell on a machine card: "on" (filled) while this browser gets the machine's
 * alerts, "off" (outline) on a running machine it could get them for, otherwise
 * none. iPhone Safari gets the outline too (its pop-up shows the install guide).
 * An indicator only; alerts are turned on and off in the pop-up.
 */
export function cardBell(support: PushSupport, waiting: boolean, status: MachineStatus): "on" | "off" | null {
  if (support !== "supported" && support !== "needs-install") return null;

  if (waiting) return "on";

  return status === "running" ? "off" : null;
}
