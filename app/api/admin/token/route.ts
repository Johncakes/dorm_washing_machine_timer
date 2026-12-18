import { AccountRemoveSchema, AccountRenameSchema, MAX_ACCOUNTS, TokenRequestSchema } from "@/lib/laundry/schemas";
import type { PollerStatus } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { guard } from "@/lib/server/guard";
import { demoLayout } from "@/lib/server/fake-smartthings";
import {
  AccountError,
  adminLayout,
  adoptToken,
  devicesFor,
  pollerStatus,
  removeAccount,
  renameAccount,
  replaceLayout,
} from "@/lib/server/poller";
import { apiError, json, readJsonBody, upstreamErrorResponse } from "@/lib/server/responses";
import { UpstreamError, isDemoToken, listMachines, numberMachines, readMachineStatuses } from "@/lib/server/smartthings";

const TOKEN_PATTERN = /^[A-Za-z0-9._~-]{20,2048}$/;

const NO_ACCOUNT = () => apiError("NO_ACCOUNT", "그 계정을 찾지 못했어요. 페이지를 새로고침해 주세요.", 404);

/** The admin check shared by every method here. Returns an error Response, or null to go on. */
async function adminOnly(request: Request, mutation: boolean): Promise<Response | null> {
  const ctx = guard(request, { mutation });

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  return null;
}

/**
 * Gives the poller a SmartThings token: finds the token's washers and dryers,
 * checks the linked ones can be read, then renews the given account's token, or
 * adds an account when none is given. Admin only.
 */
export async function POST(request: Request) {
  const denied = await adminOnly(request, true);

  if (denied) return denied;

  const body = await readJsonBody(request, TokenRequestSchema);
  const token = body?.token.trim().replace(/^Bearer\s+/i, "");

  if (!body || !token || !(TOKEN_PATTERN.test(token) || isDemoToken(token)))
    return apiError("BAD_TOKEN", "발급받은 토큰 문자열을 확인해 주세요.", 400);

  try {
    const found = await listMachines(token);

    if (found.length === 0) throw new UpstreamError(404);

    const numbered = numberMachines(found);
    const polled = devicesFor(numbered);
    const machines = polled.length > 0 ? await readMachineStatuses(token, polled) : [];

    // Every machine the token found, so the admin page can link any of them, with its automatic number if it got one.
    const all = found.map((machine) => ({ ...machine, id: numbered.find((device) => device.deviceId === machine.deviceId)?.id }));

    await adoptToken(token, all, machines, { accountId: body.accountId, name: body.name });

    // Pretend machines go where their names say, so every area fills in.
    if (isDemoToken(token)) replaceLayout(demoLayout(adminLayout()));

    return json<PollerStatus>(pollerStatus());
  } catch (error) {
    if (error instanceof AccountError)
      return error.code === "NO_ACCOUNT"
        ? NO_ACCOUNT()
        : apiError("TOO_MANY_ACCOUNTS", `계정은 ${MAX_ACCOUNTS}개까지 연결할 수 있어요.`, 400);

    return upstreamErrorResponse(error instanceof UpstreamError ? error : new UpstreamError(503));
  }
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
