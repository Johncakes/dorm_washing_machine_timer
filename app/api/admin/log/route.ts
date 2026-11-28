import type { AdminLogResponse } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { readUsageLog } from "@/lib/server/cycles";
import { guard } from "@/lib/server/guard";
import { pollerStatus, usageLog } from "@/lib/server/poller";
import { apiError, json } from "@/lib/server/responses";

/** How far back the log page looks. */
const LOG_DAYS = 7;

/** The poller's status and the last week of machine use. Admin only. */
export async function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  const since = new Date(Date.now() - LOG_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const db = usageLog();
  const log = db ? readUsageLog(db, since) : { cycles: [], outages: [] };

  return json<AdminLogResponse>({ poller: pollerStatus(), ...log, since });
}
