import { isAdmin } from "@/lib/server/admin";
import { guard, publicOrigin } from "@/lib/server/guard";
import { CALLBACK_PATH, authorizeUrl, oauthConfig } from "@/lib/server/oauth";
import { SignInFromSchema, signInCookie } from "@/lib/server/oauth-state";
import { apiError } from "@/lib/server/responses";

/**
 * Sends the admin to Samsung to sign in and allow the app. `?account=N` renews
 * that account; without it a new account is added. `?from=board` comes back to
 * the dashboard instead of /admin. Admin only.
 */
export async function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  const config = oauthConfig();

  if (!config) return apiError("SERVER_SETUP", "SmartThings 앱 설정(LAUNDRY_ST_CLIENT_ID)이 서버에 없어요.", 503);

  const params = new URL(request.url).searchParams;
  const account = Number(params.get("account"));
  const accountId = Number.isInteger(account) && account > 0 ? account : undefined;
  const from = SignInFromSchema.safeParse(params.get("from")).data;
  const { state, cookie } = await signInCookie(ctx.sessionKey, ctx.secure, accountId, from);
  const redirectUri = `${publicOrigin(request).origin}${CALLBACK_PATH}`;

  return new Response(null, {
    status: 303,
    headers: { Location: authorizeUrl(config, redirectUri, state), "Set-Cookie": cookie, "Cache-Control": "no-store" },
  });
}
