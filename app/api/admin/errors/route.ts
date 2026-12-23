import type { ErrorLogResponse } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { clearErrors, loggedErrors } from "@/lib/server/error-log";
import { guard } from "@/lib/server/guard";
import { usageLog } from "@/lib/server/poller";
import { apiError, json } from "@/lib/server/responses";

async function answer(request: Request, clear: boolean) {
  const ctx = guard(request, { mutation: clear });

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  const db = usageLog();

  if (!db) return apiError("LOG_UNAVAILABLE", "기록을 열지 못했어요.", 503);

  if (clear) clearErrors(db);

  return json<ErrorLogResponse>({ errors: loggedErrors(db) });
}

/** The error log, the latest first. Admin only. */
export const GET = (request: Request) => answer(request, false);

/** Empties the error log. Admin only. */
export const DELETE = (request: Request) => answer(request, true);
