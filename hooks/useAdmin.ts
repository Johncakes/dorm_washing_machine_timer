"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { adminApi } from "@/lib/laundry/api-client";
import { numberByPosition } from "@/lib/laundry/machines";
import { adminDevicesQuery, adminSessionQuery, isNotAdmin, queryKeys, setAdminSession, unwrap } from "@/lib/laundry/queries";
import type { AdminDevicesRequest, DeviceRelabel } from "@/lib/laundry/types";

/** One machine as it is sent with the whole list; a new one has no id yet. */
export type SlotRequest = AdminDevicesRequest["slots"][number];

interface AdminSession {
  /** The first answer hasn't arrived yet. */
  checking: boolean;
  admin: boolean;
  setAdmin: (admin: boolean) => void;
  /** The server said this browser is no longer signed in. Stable. */
  signedOut: () => void;
  signOut: () => void;
}

/** Whether this browser is signed in as admin, shared by every component that asks. */
export function useAdmin(): AdminSession {
  const queryClient = useQueryClient();
  const session = useQuery(adminSessionQuery());
  const setAdmin = useCallback((admin: boolean) => setAdminSession(queryClient, admin), [queryClient]);
  const signedOut = useCallback(() => setAdmin(false), [setAdmin]);
  const logout = useMutation({ mutationFn: () => adminApi.logout(), onSettled: signedOut });

  return {
    checking: session.isPending,
    admin: session.data?.admin === true,
    setAdmin,
    signedOut,
    signOut: () => logout.mutate(),
  };
}

/** The machine list with each machine's SmartThings link, read only while signed in as admin. */
export function useAdminDevices(admin: boolean) {
  const queryClient = useQueryClient();
  const devices = useQuery({ ...adminDevicesQuery(), enabled: admin });
  const signedOut = isNotAdmin(devices.error);

  useEffect(() => {
    if (signedOut) setAdminSession(queryClient, false);
  }, [signedOut, queryClient]);

  return devices;
}

/**
 * Saves the whole machine list. Machines are numbered by their place in their row,
 * and the dashboard reads the new list right away.
 */
export function useLayoutSave() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (slots: readonly SlotRequest[]) => unwrap(adminApi.saveDevices({ slots: numberByPosition(slots) })),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.adminDevices, data);
      void queryClient.invalidateQueries({ queryKey: queryKeys.live });
    },
    onError: (error) => {
      if (isNotAdmin(error)) setAdminSession(queryClient, false);
    },
  });
}

/** Renames a machine in the SmartThings app. */
export function useRelabel() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (body: DeviceRelabel) => unwrap(adminApi.relabelDevice(body)),
    onSuccess: (data) => queryClient.setQueryData(queryKeys.adminDevices, data),
    onError: (error) => {
      if (isNotAdmin(error)) setAdminSession(queryClient, false);
    },
  });
}
