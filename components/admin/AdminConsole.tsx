"use client";

import { useEffect, useState } from "react";
import { usePageVisible } from "@/hooks/usePageVisible";
import { adminApi } from "@/lib/laundry/api-client";
import type { AdminLogResponse } from "@/lib/laundry/types";
import { TokenPanel } from "./TokenPanel";
import { AllLogs } from "./AllLogs";
import { DeviceLogs } from "./DeviceLogs";

/** How often the console refreshes the log while visible. */
const REFRESH_MS = 30_000;

interface AdminConsoleProps {
  onSignedOut: () => void;
}

/** The signed-in admin view: the poller's token, then the usage log. */
export function AdminConsole({ onSignedOut }: AdminConsoleProps) {
  const [log, setLog] = useState<AdminLogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Bumped to reload right away, e.g. after a new token. */
  const [reload, setReload] = useState(0);
  const visible = usePageVisible();

  useEffect(() => {
    if (!visible) return;

    let cancelled = false;

    const load = () =>
      adminApi.log().then((result) => {
        if (cancelled) return;

        if (result.ok) {
          setLog(result.data);
          setError(null);
        } else if (result.error.code === "NOT_ADMIN") {
          onSignedOut();
        } else {
          setError(result.error.message);
        }
      });

    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [visible, reload, onSignedOut]);

  const signOut = async () => {
    await adminApi.logout();
    onSignedOut();
  };

  return (
    <>
      {error && (
        <p className="notice" role="status">
          {error}
        </p>
      )}
      {log && <TokenPanel poller={log.poller} onConnected={() => setReload((n) => n + 1)} />}
      {log && <DeviceLogs cycles={log.cycles} outages={log.outages} />}
      {log && <AllLogs cycles={log.cycles} outages={log.outages} since={log.since} />}
      <button type="button" className="text-button sign-out" onClick={signOut}>
        로그아웃
      </button>
    </>
  );
}
