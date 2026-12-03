"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { retryNetworkOnce } from "@/lib/laundry/queries";
import { POLL_INTERVAL_MS } from "@/lib/laundry/types";

/** Defaults for every query; the polled ones (live board, admin status) set their own in lib/laundry/queries. */
export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: POLL_INTERVAL_MS,
        refetchOnWindowFocus: true,
        retry: retryNetworkOnce,
      },
      mutations: { retry: false },
    },
  });
}

interface ProvidersProps {
  children: React.ReactNode;
}

/** The client-side data cache for the whole app; one per browser tab. */
export function Providers({ children }: ProvidersProps) {
  const [client] = useState(makeQueryClient);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
