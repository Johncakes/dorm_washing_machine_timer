import { guard, publicOrigin } from "@/lib/server/guard";
import { CALLBACK_PATH, exchangeCode, oauthConfig } from "@/lib/server/oauth";
import { type SignInFrom, clearedSignInCookie, openSignIn } from "@/lib/server/oauth-state";
import { AccountError, adoptToken, devicesFor } from "@/lib/server/poller";
import { UpstreamError, listMachines, numberMachines, readAllDevices, readingsFromSnapshots } from "@/lib/server/smartthings";

/** Back to where the sign-in started (the dashboard or the admin page), with what happened for it to show. */
function back(request: Request, secure: boolean, result: string, from?: SignInFrom): Response {
  const path = from === "board" ? "/" : "/admin";

  return new Response(null, {
    status: 303,
    headers: {
      Location: `${publicOrigin(request).origin}${path}?smartthings=${result}`,
      "Set-Cookie": clearedSignInCookie(secure),
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Samsung sends the admin back here after sign-in. Trades the code for tokens,
 * finds the account's washers and dryers, reads them once, and hands it all to
 * the poller like a pasted token, but one that renews itself.
 */
export async function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  const params = new URL(request.url).searchParams;
  const signIn = await openSignIn(request, ctx.sessionKey, params.get("state"));

  if (!signIn) return back(request, ctx.secure, "expired");

  const code = params.get("code");

  if (!code) {
    // Samsung says why in `error`: access_denied when the admin pressed cancel, invalid_scope when
    // the app in the developer console doesn't list a scope we ask for (OAUTH_SCOPES).
    const reason = params.get("error");

    console.error("[laundry] SmartThings sign-in came back without a code:", reason, params.get("error_description"));

    return back(request, ctx.secure, reason === "invalid_scope" ? "scope" : "denied", signIn.from);
  }

  const config = oauthConfig();

  if (!config) return back(request, ctx.secure, "setup", signIn.from);

  try {
    const grant = await exchangeCode(config, code, `${publicOrigin(request).origin}${CALLBACK_PATH}`);
    const found = await listMachines(grant.accessToken);

    if (found.length === 0) return back(request, ctx.secure, "no-machines", signIn.from);

    const numbered = numberMachines(found);
    const polled = devicesFor(numbered);
    const states = polled.length > 0 ? readingsFromSnapshots(polled, await readAllDevices(grant.accessToken)).map((r) => r.state) : [];
    const all = found.map((machine) => ({ ...machine, id: numbered.find((device) => device.deviceId === machine.deviceId)?.id }));

    await adoptToken(grant.accessToken, all, states, { accountId: signIn.accountId, grant });

    return back(request, ctx.secure, "connected", signIn.from);
  } catch (error) {
    if (error instanceof AccountError)
      return back(request, ctx.secure, error.code === "NO_ACCOUNT" ? "no-account" : "too-many", signIn.from);

    console.error("[laundry] SmartThings sign-in failed:", error);

    return back(request, ctx.secure, error instanceof UpstreamError && error.status === 402 ? "plan" : "error", signIn.from);
  }
}
