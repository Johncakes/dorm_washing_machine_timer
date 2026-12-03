/**
 * Usage events for Umami Cloud (see components/Analytics.tsx). The tracker script
 * loads after the page, so events from before it arrive wait in a short queue.
 * Without a website ID, on another domain, or with the script blocked, nothing is sent.
 */

export const UMAMI_SCRIPT_URL = "https://cloud.umami.is/script.js";

/** Each event, with the values it carries. */
export interface UsageEvents {
  /** The dashboard loaded, as a home-screen app or in a browser tab. */
  "app-open": { mode: "app" | "browser" };
  /** A finished-cycle or time-increase notification was tapped. */
  "push-open": { window: "new" | "existing" };
  "machine-open": { kind: string; area: string; status: string };
  "alert-on": { kind: string };
  "alert-off": { kind: string };
  /** iPhone Safari: the alert toggle showed the add-to-home-screen guide. */
  "install-guide": Record<never, never>;
  settings: { setting: "theme" | "clock"; value: string };
  /** The 피드백 link in the header opened the feedback form. */
  "feedback-open": Record<never, never>;
}

export type UsageEvent = keyof UsageEvents;

/** The values any one event carries. */
type EventData = UsageEvents[UsageEvent];

interface Umami {
  track: (event: UsageEvent, data?: EventData) => void;
}

declare global {
  interface Window {
    umami?: Umami;
  }
}

/** Enough for the events of a page load; more are dropped if the script never loads. */
const QUEUE_LIMIT = 20;

const queue: { event: UsageEvent; data: EventData }[] = [];

export function track<E extends UsageEvent>(event: E, data: UsageEvents[E]) {
  if (globalThis.window === undefined) return;

  const umami = window.umami;

  if (umami) umami.track(event, data);
  else if (queue.length < QUEUE_LIMIT) queue.push({ event, data });
}

/** Sends what was tracked before the script loaded. */
export function flushQueued() {
  const umami = window.umami;

  if (!umami) return;

  for (const { event, data } of queue.splice(0)) umami.track(event, data);
}

/** Opened from the home screen (Android installed app, or iPhone "홈 화면에 추가"). */
export function displayMode(): "app" | "browser" {
  const iosStandalone = "standalone" in navigator && navigator.standalone === true;

  return iosStandalone || window.matchMedia("(display-mode: standalone)").matches ? "app" : "browser";
}

/** The query value the service worker adds when a notification opens a new window. */
export const FROM_PUSH = "push";

/** What the service worker posts to a dashboard it focuses for a notification. */
export const NOTIFICATION_CLICK_MESSAGE = "laundry-notification-click";
