"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { track } from "@/lib/laundry/analytics";
import { pushApi } from "@/lib/laundry/api-client";
import { machineKey, pushSupport, type PushSupport, toKeyBytes } from "@/lib/laundry/push";
import { ApiRequestError, pushConfigQuery, queryKeys, unwrap } from "@/lib/laundry/queries";
import type { PushMachine, PushSubscriptionJson } from "@/lib/laundry/types";

export interface PushAlerts {
  support: PushSupport;
  /** Keys (`washer-3`) of machines this browser gets a notification for. */
  waiting: ReadonlySet<string>;
  /** A request is in flight. */
  busy: boolean;
  /** The last failure, in Korean, or null. */
  error: string | null;
  /** Asks for a notification when `machine` finishes, or cancels one already asked for. */
  toggle: (machine: PushMachine) => Promise<void>;
}

const SW_PATH = "/sw.js";

const NONE: ReadonlySet<string> = new Set();

/** A failure whose message is shown as it is. */
export class AlertError extends Error {}

export const GENERIC_ERROR = "알림을 설정하지 못했어요. 잠시 후 다시 시도해 주세요.";

export async function registration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register(SW_PATH, { scope: "/", updateViaCache: "none" });

  return navigator.serviceWorker.ready;
}

/** This browser's push subscription as JSON, or null if it has none. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  const existing = await navigator.serviceWorker.getRegistration(SW_PATH);

  return existing ? existing.pushManager.getSubscription() : null;
}

export function subscriptionJson(subscription: PushSubscription): PushSubscriptionJson | null {
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;

  return json.endpoint && p256dh && auth ? { endpoint: json.endpoint, keys: { p256dh, auth } } : null;
}

/** The machines this browser is waiting on, or none without a push subscription. */
async function waitingMachines(): Promise<PushMachine[]> {
  const subscription = await currentSubscription().catch(() => null);

  if (!subscription) return [];

  const state = await unwrap(pushApi.send({ action: "list", endpoint: subscription.endpoint }));

  return state.waiting;
}

/** Cancels the notification for `machine`, or asks for one; returns the machines this browser now waits on. */
async function toggleAlert(machine: PushMachine, waiting: ReadonlySet<string>): Promise<PushMachine[]> {
  const existing = await currentSubscription().catch(() => null);

  if (waiting.has(machineKey(machine)) && existing)
    return (await unwrap(pushApi.send({ action: "cancel", endpoint: existing.endpoint, machine }))).waiting;

  const json = await subscribeBrowser();

  return (await unwrap(pushApi.send({ action: "subscribe", subscription: json, machine }))).waiting;
}

/** Asks for notification permission and returns this browser's push subscription, making one if needed. */
export async function subscribeBrowser(): Promise<PushSubscriptionJson> {
  if ((await Notification.requestPermission()) !== "granted")
    throw new AlertError("알림이 꺼져 있어요. 브라우저 설정에서 이 사이트의 알림을 허용해 주세요.");

  const config = await pushApi.config();

  if (!config.ok || !config.data.publicKey) throw new AlertError("이 서버에는 알림이 설정되지 않았어요.");

  const reg = await registration();

  const subscription =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKeyBytes(config.data.publicKey) }));

  const json = subscriptionJson(subscription);

  if (!json) throw new AlertError("이 브라우저의 알림 정보를 읽지 못했어요.");

  return json;
}

const subscribeNever = () => () => {};

const toKeys = (machines: readonly PushMachine[]): ReadonlySet<string> => new Set(machines.map(machineKey));

/**
 * Per-machine "끝나면 알림" for this browser. Subscribing registers the service
 * worker, asks for notification permission and hands the push subscription to
 * the server, which sends one notification when that machine finishes.
 */
export function usePushAlerts(): PushAlerts {
  const queryClient = useQueryClient();
  // What the browser itself offers; "checking" while rendering on the server and hydrating.
  const local = useSyncExternalStore<PushSupport>(subscribeNever, pushSupport, () => "checking");
  const config = useQuery({ ...pushConfigQuery(), enabled: local === "supported" });
  const serverOn = config.isSuccess && config.data.publicKey !== null;

  let support: PushSupport = local;

  if (local === "supported") support = config.isPending ? "checking" : serverOn ? "supported" : "server-off";

  // Which machines this browser is still waiting on; refreshed when the tab comes back, since a notification may have gone out meanwhile.
  const list = useQuery({
    queryKey: queryKeys.pushWaiting,
    queryFn: waitingMachines,
    enabled: support === "supported",
    refetchOnWindowFocus: "always",
    select: toKeys,
  });

  const waiting = list.data ?? NONE;

  const mutation = useMutation({
    mutationFn: (machine: PushMachine) => toggleAlert(machine, waiting),
    onSuccess: (machines, machine) => {
      queryClient.setQueryData(queryKeys.pushWaiting, machines);

      const on = machines.some((entry) => machineKey(entry) === machineKey(machine));

      track(on ? "alert-on" : "alert-off", { kind: machine.kind });
    },
  });

  const { mutateAsync } = mutation;
  const toggle = useCallback((machine: PushMachine) => mutateAsync(machine).then(noop, noop), [mutateAsync]);

  const error = mutation.error
    ? mutation.error instanceof AlertError || mutation.error instanceof ApiRequestError
      ? mutation.error.message
      : GENERIC_ERROR
    : null;

  return { support, waiting, busy: mutation.isPending, error, toggle };
}

function noop() {}
