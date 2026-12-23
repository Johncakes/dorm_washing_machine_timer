import { BrowserErrorSchema } from "@/lib/laundry/schemas";
import { recordBrowserError } from "@/lib/server/error-log";
import { guard } from "@/lib/server/guard";
import { usageLog } from "@/lib/server/poller";
import { SlidingWindow } from "@/lib/server/rate-limit";
import { apiError, readJsonBody } from "@/lib/server/responses";

const WINDOW_MS = 10 * 60_000;

/** Generous per address, since the whole dorm can share one. */
const perClient = new SlidingWindow(60, WINDOW_MS);
const allClients = new SlidingWindow(300, WINDOW_MS);

/** A visitor's browser reporting an error it hit, for the admin's error log. Needs no sign-in, like the dashboard. */
export async function POST(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  if (perClient.isFull(ctx.client) || allClients.isFull("*")) return apiError("RATE_LIMIT", "잠시 후 다시 시도해 주세요.", 429);

  perClient.add(ctx.client);
  allClients.add("*");

  const body = await readJsonBody(request, BrowserErrorSchema, 16_384);

  if (!body) return apiError("BAD_REPORT", "올바르지 않은 요청이에요.", 400);

  const db = usageLog();

  if (db) recordBrowserError(db, body, request.headers.get("user-agent"));

  return new Response(null, { status: 204 });
}
