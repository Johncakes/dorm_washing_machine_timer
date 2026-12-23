"use client";

import Link from "next/link";
import { useAdmin } from "@/hooks/useAdmin";
import { useHourCycle } from "@/hooks/useHourCycle";
import { Brand } from "../Brand";
import { SignOutIcon } from "../icons";
import { SettingsButton } from "../Settings";
import { AdminConsole } from "./AdminConsole";
import { LoginForm } from "./LoginForm";

/** /admin: the sign-in form, or the console once signed in. */
export function AdminPage() {
  const { checking, admin, setAdmin, signedOut, signOut } = useAdmin();
  // Re-render every time on the page when 12/24-hour is switched.
  useHourCycle();
  const view = checking ? "checking" : admin ? "signedIn" : "signedOut";

  return (
    <main className="admin">
      <header className="bar">
        <Brand />
        <div className="bar-actions">
          {view === "signedIn" && (
            <Link className="bar-button" href="/admin/errors">
              오류 기록
            </Link>
          )}
          {view === "signedIn" && (
            <button type="button" className="bar-button" onClick={signOut}>
              <SignOutIcon />
              로그아웃
            </button>
          )}
          <SettingsButton />
        </div>
      </header>

      {view === "signedOut" && <LoginForm onSignedIn={() => setAdmin(true)} />}
      {view === "signedIn" && <AdminConsole onSignedOut={signedOut} />}
    </main>
  );
}
