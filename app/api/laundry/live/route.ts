import { guard } from "@/lib/server/guard";
import { revalidatedJson } from "@/lib/server/responses";
import { liveSnapshot } from "@/lib/server/poller";

/**
 * The server poller's latest reading. Needs no sign-in and never contacts Samsung. Every
 * phone asks every poll interval, so the body is built once per change and phones that
 * already have it get a 304.
 */
export function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  const { text, etag } = liveSnapshot();

  return revalidatedJson(request, text, etag);
}
