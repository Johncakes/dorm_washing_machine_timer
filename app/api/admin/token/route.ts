import { AccountRemoveSchema, AccountRenameSchema } from "@/lib/laundry/schemas";
import type { PollerStatus } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { guard } from "@/lib/server/guard";
import { pollerStatus, removeAccount, renameAccount } from "@/lib/server/poller";
import { apiError, json, readJsonBody } from "@/lib/server/responses";

const NO_ACCOUNT = () => apiError("NO_ACCOUNT", "그 계정을 찾지 못했어요. 페이지를 새로고침해 주세요.", 404);

/** The admin check shared by every method here. Returns an error Response, or null to go on. */
async function adminOnly(request: Request, mutation: boolean): Promise<Response | null> {
  const ctx = guard(request, { mutation });

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  return null;
}

/** Renames an account. Admin only. */
export async function PATCH(request: Request) {
  const denied = await adminOnly(request, true);

  if (denied) return denied;

  const body = await readJsonBody(request, AccountRenameSchema);

  if (!body) return apiError("BAD_ACCOUNT", "계정 이름을 확인해 주세요.", 400);

  if (!renameAccount(body.accountId, body.name)) return NO_ACCOUNT();

  return json<PollerStatus>(pollerStatus());
}

/** Removes an account and forgets its token. Admin only. */
export async function DELETE(request: Request) {
  const denied = await adminOnly(request, true);

  if (denied) return denied;

  const body = await readJsonBody(request, AccountRemoveSchema);

  if (!body) return apiError("BAD_ACCOUNT", "계정을 다시 선택해 주세요.", 400);

  if (!removeAccount(body.accountId)) return NO_ACCOUNT();

  return json<PollerStatus>(pollerStatus());
}
