import { LoginRequestSchema } from "@/lib/laundry/schemas";
import type { AdminSessionResponse } from "@/lib/laundry/types";
import {
  adminCookie,
  adminCredentials,
  checkCredentials,
  lockoutSeconds,
  recordFailure,
  recordSuccess,
  sealAdmin,
} from "@/lib/server/admin";
import { guard } from "@/lib/server/guard";
import { apiError, json, readJsonBody } from "@/lib/server/responses";

/**
 * Signs in with the admin account from .env.local. Five wrong tries in ten minutes lock
 * sign-in for that client for five minutes; fifty from all clients together lock it for everyone.
 */
export async function POST(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  const credentials = adminCredentials();

  if (!credentials)
    return apiError("SERVER_SETUP", "관리자 계정이 설정되지 않았어요. LAUNDRY_ADMIN_USER와 LAUNDRY_ADMIN_PASSWORD를 확인해 주세요.", 503);

  const locked = lockoutSeconds(ctx.client);

  if (locked > 0)
    return apiError("RATE_LIMIT", "로그인 시도가 너무 많아요. 잠시 후 다시 시도해 주세요.", 429, {
      retryAfter: locked,
      headers: { "Retry-After": String(locked) },
    });

  const body = await readJsonBody(request, LoginRequestSchema);

  if (!body || !checkCredentials(credentials, body.user, body.password)) {
    recordFailure(ctx.client);

    return apiError("BAD_LOGIN", "아이디 또는 비밀번호가 맞지 않아요.", 401);
  }

  recordSuccess(ctx.client);

  const cookie = adminCookie(await sealAdmin(credentials.user, ctx.sessionKey), ctx.secure);

  return json<AdminSessionResponse>({ admin: true }, 200, { "Set-Cookie": cookie });
}
