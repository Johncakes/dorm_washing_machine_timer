import type { PollerStatus } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { guard } from "@/lib/server/guard";
import { pollerStatus } from "@/lib/server/poller";
import { apiError, json } from "@/lib/server/responses";

/** The poller's token and polling status. Admin only. */
export async function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  return json<PollerStatus>(pollerStatus());
}
