"use client";

import { useCallback, useEffect, useState } from "react";
import { pushApi } from "@/lib/laundry/api-client";
import { machineKey, pushSupport, type PushSupport, toKeyBytes } from "@/lib/laundry/push";
import type { PushMachine, PushSubscriptionJson } from "@/lib/laundry/types";
import { usePageVisible } from "./usePageVisible";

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

async function registration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register(SW_PATH, { scope: "/", updateViaCache: "none" });

  return navigator.serviceWorker.ready;
}

/** This browser's push subscription as JSON, or null if it has none. */
async function currentSubscription(): Promise<PushSubscription | null> {
  const existing = await navigator.serviceWorker.getRegistration(SW_PATH);

  return existing ? existing.pushManager.getSubscription() : null;
}

function subscriptionJson(subscription: PushSubscription): PushSubscriptionJson | null {
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;

  return json.endpoint && p256dh && auth ? { endpoint: json.endpoint, keys: { p256dh, auth } } : null;
}

/**
 * Per-machine "끝나면 알림" for this browser. Subscribing registers the service
 * worker, asks for notification permission and hands the push subscription to
 * the server, which sends one notification when that machine finishes.
 */
export function usePushAlerts(): PushAlerts {
  const [support, setSupport] = useState<PushSupport>("checking");
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visible = usePageVisible();

  const apply = (machines: readonly PushMachine[]) => setWaiting(new Set(machines.map(machineKey)));

  // Which machines this browser is still waiting on; refreshed when the tab comes back, since a notification may have gone out meanwhile.
  useEffect(() => {
    if (!visible) return;

    let cancelled = false;

    void (async () => {
      const local = pushSupport();

      if (local !== "supported") {
        if (!cancelled) setSupport(local);

        return;
      }

      const config = await pushApi.config();

      if (cancelled) return;

      setSupport(config.ok && config.data.publicKey ? "supported" : "server-off");

      const subscription = config.ok && config.data.publicKey ? await currentSubscription().catch(() => null) : null;

      if (!subscription || cancelled) return;

      const result = await pushApi.send({ action: "list", endpoint: subscription.endpoint });

      if (!cancelled && result.ok) apply(result.data.waiting);
    })();

    return () => {
      cancelled = true;
    };
  }, [visible]);

  const toggle = useCallback(
    async (machine: PushMachine) => {
      setBusy(true);
      setError(null);

      try {
        const existing = await currentSubscription().catch(() => null);

        if (waiting.has(machineKey(machine)) && existing) {
          const result = await pushApi.send({ action: "cancel", endpoint: existing.endpoint, machine });

          if (result.ok) apply(result.data.waiting);
          else setError(result.error.message);

          return;
        }

        if ((await Notification.requestPermission()) !== "granted") {
          setError("알림이 꺼져 있어요. 브라우저 설정에서 이 사이트의 알림을 허용해 주세요.");

          return;
        }

        const config = await pushApi.config();

        if (!config.ok || !config.data.publicKey) {
          setError("이 서버에는 알림이 설정되지 않았어요.");

          return;
        }

        const reg = await registration();

        const subscription =
          (await reg.pushManager.getSubscription()) ??
          (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKeyBytes(config.data.publicKey) }));

        const json = subscriptionJson(subscription);

        if (!json) {
          setError("이 브라우저의 알림 정보를 읽지 못했어요.");

          return;
        }

        const result = await pushApi.send({ action: "subscribe", subscription: json, machine });

        if (result.ok) apply(result.data.waiting);
        else setError(result.error.message);
      } catch {
        setError("알림을 설정하지 못했어요. 잠시 후 다시 시도해 주세요.");
      } finally {
        setBusy(false);
      }
    },
    [waiting],
  );

  return { support, waiting, busy, error, toggle };
}
