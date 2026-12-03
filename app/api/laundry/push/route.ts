import { PushRequestSchema } from "@/lib/laundry/schemas";
import type { PushConfigResponse, PushStateResponse } from "@/lib/laundry/types";
import { guard } from "@/lib/server/guard";
import { currentReading, underMaintenance, usageLog } from "@/lib/server/poller";
import {
  MAX_SUBSCRIBERS_PER_MACHINE,
  addSubscription,
  isPushEndpoint,
  otherSubscribers,
  recordSignup,
  removeSubscription,
  signupLimitReached,
  vapidConfig,
  waitingMachines,
} from "@/lib/server/push";
import { apiError, json, readJsonBody } from "@/lib/server/responses";

/** The VAPID public key a browser subscribes with, or null when push isn't set up on this server. */
export function GET(request: Request) {
  const ctx = guard(request);

  if (ctx instanceof Response) return ctx;

  return json<PushConfigResponse>({ publicKey: vapidConfig()?.publicKey ?? null });
}

/**
 * Asks for, cancels or lists "this machine finished" notifications for one
 * browser, identified by its push endpoint. Needs no sign-in, like the dashboard.
 * Only a running or paused machine can be subscribed to, so every stored request
 * is waiting for a cycle that is actually going.
 */
export async function POST(request: Request) {
  const ctx = guard(request, { mutation: true });

  if (ctx instanceof Response) return ctx;

  const db = usageLog();

  if (!vapidConfig() || !db) return apiError("PUSH_UNAVAILABLE", "이 서버에는 알림이 설정되지 않았어요.", 503);

  const body = await readJsonBody(request, PushRequestSchema);
  const endpoint = body?.action === "subscribe" ? body.subscription.endpoint : body?.endpoint;

  if (!body || !endpoint || !isPushEndpoint(endpoint))
    return apiError("PUSH_BAD_SUBSCRIPTION", "이 브라우저의 알림 정보를 읽지 못했어요. 페이지를 새로고침해 주세요.", 400);

  if (body.action === "subscribe") {
    const { kind, id } = body.machine;
    const machine = currentReading()?.find((reading) => reading.kind === kind && reading.id === id);

    if (underMaintenance(body.machine)) return apiError("PUSH_NOT_RUNNING", "점검 중인 기기는 알림을 받을 수 없어요.", 409);

    if (machine?.status !== "running" && machine?.status !== "paused")
      return apiError("PUSH_NOT_RUNNING", "작동 중인 기기만 알림을 받을 수 있어요.", 409);

    if (signupLimitReached(ctx.client)) return apiError("RATE_LIMIT", "알림 신청이 너무 많아요. 잠시 후 다시 시도해 주세요.", 429);

    if (otherSubscribers(db, body.machine, endpoint) >= MAX_SUBSCRIBERS_PER_MACHINE)
      return apiError("RATE_LIMIT", "이 기기는 알림 신청이 가득 찼어요.", 429);

    recordSignup(ctx.client);
    addSubscription(db, body.subscription, body.machine, new Date().toISOString());
  }

  if (body.action === "cancel") removeSubscription(db, endpoint, body.machine);

  return json<PushStateResponse>({ waiting: waitingMachines(db, endpoint) });
}
