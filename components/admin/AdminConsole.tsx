"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { adminApi } from "@/lib/laundry/api-client";
import { adminStatusQuery, isNotAdmin, queryKeys } from "@/lib/laundry/queries";
import { DevicesPanel } from "./DevicesPanel";
import { TokenPanel } from "./TokenPanel";

interface AdminConsoleProps {
  onSignedOut: () => void;
}

/** The signed-in admin view: the SmartThings accounts, then the machine list. */
export function AdminConsole({ onSignedOut }: AdminConsoleProps) {
  const queryClient = useQueryClient();
  // Refreshed every 30 seconds while visible (see `adminStatusQuery`).
  const status = useQuery(adminStatusQuery());
  const signedOut = isNotAdmin(status.error);
  const error = status.isError && !signedOut ? status.error.message : null;

  useEffect(() => {
    if (signedOut) onSignedOut();
  }, [signedOut, onSignedOut]);

  /** Reloads the status and the machine list right away, e.g. after a new token. */
  const reload = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.adminStatus });
    void queryClient.invalidateQueries({ queryKey: queryKeys.adminDevices });
  }, [queryClient]);

  const signOut = useMutation({
    mutationFn: () => adminApi.logout(),
    onSettled: onSignedOut,
  });

  return (
    <>
      {error && (
        <p className="notice" role="status">
          {error}
        </p>
      )}
      {status.data && <TokenPanel poller={status.data} onChanged={reload} />}
      <DevicesPanel onSaved={reload} onSignedOut={onSignedOut} />
      <button type="button" className="text-button sign-out" onClick={() => signOut.mutate()}>
        로그아웃
      </button>
    </>
  );
}
