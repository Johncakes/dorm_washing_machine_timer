"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { adminApi } from "@/lib/laundry/api-client";
import { Brand } from "../Brand";
import { ClockToggle, useHourCycle } from "../ClockToggle";
import { ThemeToggle } from "../ThemeToggle";
import { AdminConsole } from "./AdminConsole";
import { LoginForm } from "./LoginForm";

type View = "checking" | "signedOut" | "signedIn";

/** /admin: the sign-in form, or the console once signed in. */
export function AdminPage() {
  const [view, setView] = useState<View>("checking");
  // Re-render every time on the page when 12/24-hour is switched.
  useHourCycle();
  // Stable, so the console's refresh effect doesn't restart on every render.
  const signedOut = useCallback(() => setView("signedOut"), []);

  useEffect(() => {
    let cancelled = false;

    void adminApi.session().then((result) => {
      if (!cancelled) setView(result.ok && result.data.admin ? "signedIn" : "signedOut");
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="admin">
      <header className="bar">
        <Brand />
        <div className="bar-actions">
          <Link className="text-link" href="/">
            대시보드
          </Link>
          <ClockToggle />
          <ThemeToggle />
        </div>
      </header>

      {view === "signedOut" && <LoginForm onSignedIn={() => setView("signedIn")} />}
      {view === "signedIn" && <AdminConsole onSignedOut={signedOut} />}
    </main>
  );
}
