"use client";

import { useQuery } from "@tanstack/react-query";
import { defaultLayout } from "@/lib/laundry/machines";
import { liveQuery } from "@/lib/laundry/queries";
import type { LayoutSlot, LiveMachineState } from "@/lib/laundry/types";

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
 * visible (see `liveQuery`). Anyone can read it; there is nothing to connect in the browser.
 */
export function useLiveBoard(): LiveBoard {
  const { data, isError, isPending } = useQuery(liveQuery());

  if (isPending) return INITIAL;

  // A failed request is shown as Offline with no readings, never as stale data. The machine list stays as it was.
  if (isError) return { ...INITIAL, layout: data?.layout ?? INITIAL.layout, loading: false };

  return { ...data, loading: false };
}
