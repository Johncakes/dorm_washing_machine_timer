import { TokenRequestSchema } from "@/lib/laundry/schemas";
import type { PollerStatus } from "@/lib/laundry/types";
import { isAdmin } from "@/lib/server/admin";
import { guard } from "@/lib/server/guard";
import { adoptToken, pollerStatus } from "@/lib/server/poller";
import { apiError, json, readJsonBody, upstreamErrorResponse } from "@/lib/server/responses";
import { UpstreamError, discoverMachines, readMachineStatuses } from "@/lib/server/smartthings";

const TOKEN_PATTERN = /^[A-Za-z0-9._~-]{20,2048}$/;

/**
 * Gives the poller a new SmartThings token: finds the token's washers and dryers,
 * checks they can be read, then replaces the poller's token. Admin only.
 */
export async function POST(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  if (!(await isAdmin(request, ctx))) return apiError("NOT_ADMIN", "관리자 로그인이 필요해요.", 401);

  const body = await readJsonBody(request, TokenRequestSchema);
  const token = body?.token.trim().replace(/^Bearer\s+/i, "");

  if (!token || !TOKEN_PATTERN.test(token)) return apiError("BAD_TOKEN", "발급받은 토큰 문자열을 확인해 주세요.", 400);

  try {
    const devices = await discoverMachines(token);

    if (devices.length === 0) throw new UpstreamError(404);

    const machines = await readMachineStatuses(token, devices);
    await adoptToken(token, devices, machines);

    return json<PollerStatus>(pollerStatus());
  } catch (error) {
    return upstreamErrorResponse(error instanceof UpstreamError ? error : new UpstreamError(503));
  }
}
