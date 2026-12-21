"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { adminApi } from "@/lib/laundry/api-client";
import { pushSupport, type PushSupport } from "@/lib/laundry/push";
import { ApiRequestError, queryKeys, unwrap } from "@/lib/laundry/queries";
import { AlertError, GENERIC_ERROR, currentSubscription, subscribeBrowser } from "./usePushAlerts";

export interface AdminAlerts {
  /** Push works in this browser. The server's side shows up as an error when it's off. */
  supported: boolean;
  /** This browser gets the admin alerts. */
  on: boolean;
  busy: boolean;
  /** The last failure, in Korean, or null. */
  error: string | null;
  toggle: () => void;
}

const subscribeNever = () => () => {};

async function alertsOn(): Promise<boolean> {
  const subscription = await currentSubscription().catch(() => null);

  if (!subscription) return false;

  return (await unwrap(adminApi.push({ action: "status", endpoint: subscription.endpoint }))).on;
}

async function toggleAlerts(on: boolean): Promise<boolean> {
  const existing = await currentSubscription().catch(() => null);

  if (on && existing) return (await unwrap(adminApi.push({ action: "cancel", endpoint: existing.endpoint }))).on;

  const subscription = await subscribeBrowser();

  return (await unwrap(adminApi.push({ action: "subscribe", subscription }))).on;
}

/** The admin's own alerts (dashboard Offline, expired token, failed Samsung sign-in renewal) for this browser. */
export function useAdminAlerts(): AdminAlerts {
  const queryClient = useQueryClient();
  const local = useSyncExternalStore<PushSupport>(subscribeNever, pushSupport, () => "checking");
  const supported = local === "supported";
  const status = useQuery({ queryKey: queryKeys.adminAlerts, queryFn: alertsOn, enabled: supported });
  const on = status.data ?? false;

  const mutation = useMutation({
    mutationFn: () => toggleAlerts(on),
    onSuccess: (next) => queryClient.setQueryData(queryKeys.adminAlerts, next),
  });

  const error = mutation.error
    ? mutation.error instanceof AlertError || mutation.error instanceof ApiRequestError
      ? mutation.error.message
      : GENERIC_ERROR
    : null;

  return { supported, on, busy: mutation.isPending || status.isLoading, error, toggle: () => mutation.mutate() };
}
