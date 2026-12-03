"use client";

import { useEffect, useState } from "react";
import { laundryApi } from "@/lib/laundry/api-client";
import { defaultLayout } from "@/lib/laundry/machines";
import { POLL_INTERVAL_MS, type LayoutSlot, type LiveMachineState } from "@/lib/laundry/types";
import { usePageVisible } from "./usePageVisible";

interface LiveBoard {
  /** The server has a fresh reading. */
  live: boolean;
  /** Every machine on the dashboard, in order, as the admin set them up. */
  layout: LayoutSlot[];
  machines: LiveMachineState[];
  /** Latest time the server's SmartThings token can still work, or null without one. */
  tokenExpiresBy: string | null;
  /** The first answer from the server hasn't arrived yet. */
  loading: boolean;
}

const INITIAL: LiveBoard = { live: false, layout: defaultLayout(), machines: [], tokenExpiresBy: null, loading: true };

/**
 * Reads the server poller's latest reading every poll interval while the tab is
 * visible. Anyone can read it; there is nothing to connect in the browser.
 */
export function useLiveBoard(): LiveBoard {
  const [board, setBoard] = useState<LiveBoard>(INITIAL);
  const visible = usePageVisible();

  useEffect(() => {
    if (!visible) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      const result = await laundryApi.live();

      if (cancelled) return;

      // A failed request is shown as Offline with no readings, never as stale data. The machine list stays as it was.
      setBoard((previous) => (result.ok ? { ...result.data, loading: false } : { ...INITIAL, layout: previous.layout, loading: false }));
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    };

    void poll();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible]);

  return board;
}
