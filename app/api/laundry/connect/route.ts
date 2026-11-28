import { ConnectRequestSchema } from "@/lib/laundry/schemas";
import { POLL_INTERVAL_MS, type StatusResponse } from "@/lib/laundry/types";
import { guard } from "@/lib/server/guard";
import { apiError, json, upstreamErrorResponse } from "@/lib/server/responses";
import { adoptToken } from "@/lib/server/poller";
import { SESSION_MAX_AGE_SECONDS, sealSession, sessionCookie } from "@/lib/server/session";
import { UpstreamError, discoverMachines, readMachineStatuses } from "@/lib/server/smartthings";
import { rememberStatus } from "@/lib/server/status-cache";

const MAX_BODY_LENGTH = 4096;
const TOKEN_PATTERN = /^[A-Za-z0-9._~-]{20,2048}$/;

async function readToken(request: Request): Promise<string | null> {
  try {
    const text = await request.text();

    if (text.length > MAX_BODY_LENGTH) return null;

    const body = ConnectRequestSchema.safeParse(JSON.parse(text));

    if (!body.success) return null;

    const token = body.data.token.trim().replace(/^Bearer\s+/i, "");

    return TOKEN_PATTERN.test(token) ? token : null;
  } catch {
    return null;
  }
}

/**
 * Finds the token's washers and dryers, checks they can be read, and stores the
 * token with the machine numbering in an encrypted cookie. The server poller also
 * takes the token, replacing any earlier one, so usage keeps being logged.
 */
export async function POST(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  const token = await readToken(request);

  if (!token) return apiError("BAD_TOKEN", "발급받은 토큰 문자열을 확인해 주세요.", 400);

  try {
    const devices = await discoverMachines(token);

    if (devices.length === 0) throw new UpstreamError(404);

    const machines = await readMachineStatuses(token, devices);

    const session = {
      id: crypto.randomUUID(),
      userId: ctx.userId,
      token,
      machines: devices,
      expiresAt: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
    };

    const cookie = sessionCookie(await sealSession(session, ctx.sessionKey), ctx.secure);
    rememberStatus(session.id, machines);
    // The server keeps logging with this token after the browser closes.
    await adoptToken(token, devices, machines);

    return json<StatusResponse>({ connected: true, machines, pollIntervalMs: POLL_INTERVAL_MS }, 200, {
      "Set-Cookie": cookie,
    });
  } catch (error) {
    return upstreamErrorResponse(error instanceof UpstreamError ? error : new UpstreamError(503), ctx.secure);
  }
}
