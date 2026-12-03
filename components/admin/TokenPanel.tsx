"use client";

import { useState } from "react";
import { useNow } from "@/hooks/useNow";
import { adminApi } from "@/lib/laundry/api-client";
import { tokenWarning } from "@/lib/laundry/format";
import { dateTime } from "@/lib/laundry/log-format";
import type { PollerStatus } from "@/lib/laundry/types";

const TOKEN_PAGE = "https://account.smartthings.com/tokens";

interface TokenPanelProps {
  poller: PollerStatus;
  onConnected: () => void;
}

/**
 * The poller's SmartThings token: whether it is live, when it expires at the
 * latest, and a field for a new one. The token input is uncontrolled and cleared
 * right after submit, so the token never lives in React state.
 */
export function TokenPanel({ poller, onConnected }: TokenPanelProps) {
  const now = useNow(30_000);
  const [feedback, setFeedback] = useState<{ message: string; success: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const warning = tokenWarning(poller.tokenExpiresBy, now);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const token = String(new FormData(form).get("token") ?? "").trim();
    form.reset();

    if (!token) return;

    setBusy(true);
    const result = await adminApi.connectToken(token);
    setBusy(false);

    if (result.ok) {
      setFeedback({ message: `${result.data.machineCount}대 연결됨`, success: true });
      onConnected();
    } else {
      setFeedback({ message: result.error.message, success: false });
    }
  };

  return (
    <section className="panel" aria-labelledby="token-title">
      <div className="panel-head">
        <h2 id="token-title">SmartThings</h2>
        <span className="status" data-state={poller.live ? "live" : "offline"}>
          <span className="status-dot" aria-hidden="true" />
          {poller.live ? "Live" : "Offline"}
        </span>
      </div>

      {warning && (
        <p className="notice" role="status">
          {warning}
        </p>
      )}

      <dl className="facts">
        <div>
          <dt>연결한 시각</dt>
          <dd>{poller.tokenSetAt ? dateTime(poller.tokenSetAt) : "—"}</dd>
        </div>
        <div>
          <dt>늦어도 만료</dt>
          <dd>{poller.tokenExpiresBy ? dateTime(poller.tokenExpiresBy) : "—"}</dd>
        </div>
        <div>
          <dt>기기</dt>
          <dd>{poller.machineCount}대</dd>
        </div>
        <div>
          <dt>기록</dt>
          <dd>{poller.logging ? "저장 중" : "저장 안 됨"}</dd>
        </div>
      </dl>

      <form className="connect-form" onSubmit={handleSubmit}>
        <label className="visually-hidden" htmlFor="samsung-token">
          새 SmartThings 토큰
        </label>
        <input
          id="samsung-token"
          name="token"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          maxLength={2048}
          placeholder="새 토큰"
        />
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "확인 중…" : "연결"}
        </button>
      </form>
      <p className={`feedback${feedback?.success ? " success" : ""}`} role="status" aria-live="polite">
        {feedback?.message}
      </p>
      <a className="text-link" href={TOKEN_PAGE} target="_blank" rel="noreferrer">
        토큰 발급
      </a>
    </section>
  );
}
