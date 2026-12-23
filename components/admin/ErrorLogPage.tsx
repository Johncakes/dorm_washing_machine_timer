"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useAdmin } from "@/hooks/useAdmin";
import { useHourCycle } from "@/hooks/useHourCycle";
import { adminApi } from "@/lib/laundry/api-client";
import { dateTime } from "@/lib/laundry/log-format";
import { errorLogQuery, isNotAdmin, queryKeys, unwrap } from "@/lib/laundry/queries";
import type { LoggedError } from "@/lib/laundry/types";
import { Brand } from "../Brand";
import { SettingsButton } from "../Settings";
import { DeleteButton } from "./DeleteButton";
import { LoginForm } from "./LoginForm";

/** /admin/errors: the sign-in form, or the error log once signed in. */
export function ErrorLogPage() {
  const { checking, admin, setAdmin, signedOut } = useAdmin();
  // Re-render every time on the page when 12/24-hour is switched.
  useHourCycle();

  return (
    <main className="admin">
      <header className="bar">
        <Brand />
        <div className="bar-actions">
          <SettingsButton />
        </div>
      </header>

      {!checking && !admin && <LoginForm onSignedIn={() => setAdmin(true)} />}
      {admin && <ErrorLog onSignedOut={signedOut} />}
    </main>
  );
}

function ErrorLog({ onSignedOut }: { onSignedOut: () => void }) {
  const queryClient = useQueryClient();
  const log = useQuery(errorLogQuery());

  const clear = useMutation({
    mutationFn: () => unwrap(adminApi.clearErrors()),
    onSuccess: (data) => queryClient.setQueryData(queryKeys.adminErrors, data),
  });

  const failure = clear.error ?? log.error;
  const signedOut = isNotAdmin(failure);

  useEffect(() => {
    if (signedOut) onSignedOut();
  }, [signedOut, onSignedOut]);

  const errors = log.data?.errors;

  return (
    <section className="panel" aria-labelledby="errors-title">
      <div className="panel-head">
        <h2 id="errors-title">오류 기록</h2>
        {errors && errors.length > 0 && <DeleteButton label="오류 기록 전체" disabled={clear.isPending} onConfirm={() => clear.mutate()} />}
      </div>

      {failure && !signedOut && (
        <p className="notice" role="status">
          {failure.message}
        </p>
      )}
      {log.isPending && <p className="panel-note">불러오는 중…</p>}
      {errors?.length === 0 && <p className="panel-note">오류 없음</p>}
      {errors && errors.length > 0 && (
        <ul className="error-log">
          {errors.map((error) => (
            <ErrorRow key={error.id} error={error} />
          ))}
        </ul>
      )}
    </section>
  );
}

const SOURCES: Record<LoggedError["source"], string> = { server: "서버", browser: "브라우저" };

/** One error; tapping it opens the stack and where it happened. */
function ErrorRow({ error }: { error: LoggedError }) {
  const where = [error.page, error.browser].filter((part) => part !== null).join("\n");

  return (
    <li>
      <details>
        <summary>
          <span className="error-message">{error.message}</span>
          <span className="error-meta">
            {SOURCES[error.source]} · {dateTime(error.lastAt)}
            {error.count > 1 && ` · ${error.count}회`}
          </span>
        </summary>
        <pre>
          {[error.count > 1 ? `처음 ${dateTime(error.firstAt)}` : "", where, error.detail].filter(Boolean).join("\n\n") || error.message}
        </pre>
      </details>
    </li>
  );
}
