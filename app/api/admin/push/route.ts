import { AdminPushRequestSchema } from "@/lib/laundry/schemas";
import type { AdminPushStateResponse } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { addAdminBrowser, isAdminBrowser, removeAdminBrowser } from "@/lib/server/alerts";
import { guard } from "@/lib/server/guard";
import { usageLog } from "@/lib/server/poller";
import { isPushEndpoint, vapidConfig } from "@/lib/server/push";
import { apiError, json, readJsonBody } from "@/lib/server/responses";

/**
 * Turns the admin alerts (dashboard Offline, expired token, failed Samsung sign-in
 * renewal) on or off for one browser, or says whether they are on. Admin only.
 */
export async function POST(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  const db = usageLog();

  if (!vapidConfig() || !db) return apiError("PUSH_UNAVAILABLE", "이 서버에는 알림이 설정되지 않았어요.", 503);

  const body = await readJsonBody(request, AdminPushRequestSchema);
  const endpoint = body?.action === "subscribe" ? body.subscription.endpoint : body?.endpoint;

  if (!body || !endpoint || !isPushEndpoint(endpoint))
    return apiError("PUSH_BAD_SUBSCRIPTION", "이 브라우저의 알림 정보를 읽지 못했어요. 페이지를 새로고침해 주세요.", 400);

  if (body.action === "subscribe") addAdminBrowser(db, body.subscription, new Date().toISOString());

  if (body.action === "cancel") removeAdminBrowser(db, endpoint);

  return json<AdminPushStateResponse>({ on: isAdminBrowser(db, endpoint) });
}
