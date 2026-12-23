"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/laundry/report-error";

/** The page shown when rendering fails: one line and a retry button. */
export function ErrorScreen({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    reportError(error);
  }, [error]);

  return (
    <main className="error-screen">
      <h1>문제가 생겼어요</h1>
      <button type="button" className="primary" onClick={() => retry()}>
        다시 시도
      </button>
    </main>
  );
}
