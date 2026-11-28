"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_HOUR_CYCLE, hourCycle, setHourCycle, subscribeHourCycle } from "@/lib/laundry/clock";

/** The 12/24-hour setting, re-rendering the caller when it changes. */
export function useHourCycle() {
  return useSyncExternalStore(subscribeHourCycle, hourCycle, () => DEFAULT_HOUR_CYCLE);
}

/** A small pill that switches times between "6:22 PM" and "18:22". It shows the format in use. */
export function ClockToggle() {
  const cycle = useHourCycle();
  const next = cycle === "12" ? "24" : "12";

  return (
    <button
      type="button"
      className="clock-toggle"
      aria-label={next === "24" ? "24시간제로 전환" : "12시간제(AM/PM)로 전환"}
      title={next === "24" ? "24시간제로 보기" : "AM/PM으로 보기"}
      onClick={() => setHourCycle(next)}
    >
      {cycle === "12" ? "AM/PM" : "24H"}
    </button>
  );
}
