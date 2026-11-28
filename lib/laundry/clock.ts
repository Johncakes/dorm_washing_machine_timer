/**
 * How times are written: 12-hour with AM/PM ("6:22 PM", the default) or
 * 24-hour ("18:22"). Always Korea time. The choice is a per-browser
 * convenience kept in localStorage, like the light/dark mode.
 */
export type HourCycle = "12" | "24";

export const HOUR_CYCLE_STORAGE_KEY = "laundry-hour-cycle";

/** Fired on window when the setting changes, so every page part re-renders. */
export const HOUR_CYCLE_EVENT = "laundry-hour-cycle-change";

export const DEFAULT_HOUR_CYCLE: HourCycle = "12";

let current: HourCycle = DEFAULT_HOUR_CYCLE;
let loaded = false;

/** The setting in use. In the browser, the saved choice is read once, on first use. */
export function hourCycle(): HourCycle {
  if (!loaded && typeof window !== "undefined") {
    loaded = true;

    try {
      const saved = localStorage.getItem(HOUR_CYCLE_STORAGE_KEY);

      if (saved === "12" || saved === "24") current = saved;
    } catch {
      // Storage unavailable (private window): keep the default.
    }
  }

  return current;
}

/** Switches the setting, remembers it in this browser, and tells the page. */
export function setHourCycle(next: HourCycle) {
  current = next;
  loaded = true;

  if (typeof window === "undefined") return;

  try {
    localStorage.setItem(HOUR_CYCLE_STORAGE_KEY, next);
  } catch {
    // Not saved, but still switched for this visit.
  }

  window.dispatchEvent(new Event(HOUR_CYCLE_EVENT));
}

export function subscribeHourCycle(onChange: () => void): () => void {
  window.addEventListener(HOUR_CYCLE_EVENT, onChange);

  return () => window.removeEventListener(HOUR_CYCLE_EVENT, onChange);
}

const parts = (date: Date, cycle: HourCycle) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: cycle === "12" ? "numeric" : "2-digit",
    minute: "2-digit",
    hourCycle: cycle === "12" ? "h12" : "h23",
  }).formatToParts(date);

const pick = (all: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) => all.find((p) => p.type === type)?.value ?? "";

/** "6:22 PM" or "18:22", in Korea time. */
export function formatClock(date: Date, cycle: HourCycle = hourCycle()): string {
  const all = parts(date, cycle);
  const time = `${pick(all, "hour")}:${pick(all, "minute")}`;

  return cycle === "12" ? `${time} ${pick(all, "dayPeriod").toUpperCase()}` : time;
}

/** "11/28 6:22 PM" or "11/28 18:22", in Korea time. */
export function formatDateClock(date: Date, cycle: HourCycle = hourCycle()): string {
  const all = parts(date, cycle);

  return `${pick(all, "month")}/${pick(all, "day")} ${formatClock(date, cycle)}`;
}
