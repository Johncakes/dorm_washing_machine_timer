import { POLL_INTERVAL_MS, type LiveResponse } from "@/lib/laundry/types";
import { guard } from "@/lib/server/guard";
import { json } from "@/lib/server/responses";
import { currentReading, publicLayout, tokenExpiresBy } from "@/lib/server/poller";

/** The server poller's latest reading. Needs no sign-in and never contacts Samsung. */
export function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  const machines = currentReading();

  return json<LiveResponse>({
    live: machines !== null,
    layout: publicLayout(),
    machines: machines ?? [],
    tokenExpiresBy: tokenExpiresBy(),
    pollIntervalMs: POLL_INTERVAL_MS,
  });
}
