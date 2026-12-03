"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_HOUR_CYCLE, hourCycle, subscribeHourCycle } from "@/lib/laundry/clock";

/** The 12/24-hour setting, re-rendering the caller when it changes. */
export function useHourCycle() {
  return useSyncExternalStore(subscribeHourCycle, hourCycle, () => DEFAULT_HOUR_CYCLE);
}
