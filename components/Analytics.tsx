"use client";

import Script from "next/script";
import { UMAMI_SCRIPT_URL, flushQueued } from "@/lib/laundry/analytics";

interface AnalyticsProps {
  websiteId: string;
  /** Only this hostname is counted, so local and preview copies send nothing. */
  domain: string | undefined;
}

/** Umami Cloud's tracker: anonymous page views, plus the events from lib/laundry/analytics.ts. */
export function Analytics({ websiteId, domain }: AnalyticsProps) {
  return <Script src={UMAMI_SCRIPT_URL} data-website-id={websiteId} data-domains={domain} onLoad={flushQueued} />;
}
