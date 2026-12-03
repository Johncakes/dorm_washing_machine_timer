"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useCallback } from "react";
import { adminSessionQuery, queryKeys } from "@/lib/laundry/queries";
import type { AdminSessionResponse } from "@/lib/laundry/types";
import { Brand } from "../Brand";
import { useHourCycle } from "@/hooks/useHourCycle";
import { BackIcon } from "../icons";
import { SettingsButton } from "../Settings";
import { AdminConsole } from "./AdminConsole";
import { LoginForm } from "./LoginForm";

/** /admin: the sign-in form, or the console once signed in. */
export function AdminPage() {
  const queryClient = useQueryClient();
  const session = useQuery(adminSessionQuery());
  // Re-render every time on the page when 12/24-hour is switched.
  useHourCycle();

  const setAdmin = useCallback(
    (admin: boolean) => {
      queryClient.setQueryData<AdminSessionResponse>(queryKeys.adminSession, { admin });

      // Nothing an admin saw stays cached after signing out.
      if (!admin) {
        queryClient.removeQueries({ queryKey: queryKeys.adminStatus });
        queryClient.removeQueries({ queryKey: queryKeys.adminDevices });
      }
    },
    [queryClient],
  );

  // Stable, so the console's queries don't restart on every render.
  const signedOut = useCallback(() => setAdmin(false), [setAdmin]);
  const view = session.isPending ? "checking" : session.data?.admin ? "signedIn" : "signedOut";

  return (
    <main className="admin">
      <header className="bar">
        <Brand />
        <div className="bar-actions">
          <SettingsButton />
        </div>
      </header>

      <Link className="back-link" href="/">
        <BackIcon />
        대시보드
      </Link>

      {view === "signedOut" && <LoginForm onSignedIn={() => setAdmin(true)} />}
      {view === "signedIn" && <AdminConsole onSignedOut={signedOut} />}
    </main>
  );
}
