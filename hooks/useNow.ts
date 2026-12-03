"use client";

import { useEffect, useState } from "react";

/** The current time in ms, refreshed every `intervalMs`, for "10초 전"-style labels. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);

    return () => clearInterval(timer);
  }, [intervalMs]);

  return now;
}
