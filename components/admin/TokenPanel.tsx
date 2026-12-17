"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNow } from "@/hooks/useNow";
import { adminApi } from "@/lib/laundry/api-client";
import { tokenWarning } from "@/lib/laundry/format";
import { dateTime } from "@/lib/laundry/log-format";
import { unwrap } from "@/lib/laundry/queries";
import { MAX_ACCOUNTS, MAX_ACCOUNT_NAME_LENGTH } from "@/lib/laundry/schemas";
import type { AccountStatus, PollerStatus, TokenRequest } from "@/lib/laundry/types";

const TOKEN_PAGE = "https://account.smartthings.com/tokens";

const STATE_LABELS: Record<AccountStatus["state"], string> = { connected: "Live", expired: "만료", paused: "잠시 대기" };

const CONNECT_URL = "/api/smartthings/connect";

/** What came back from signing in to Samsung (`/admin?smartthings=…`), as the message to show. */
const SIGN_IN_RESULTS = {
  connected: { message: "Samsung 계정을 연결했어요", success: true },
  denied: { message: "Samsung에서 연결을 허용하지 않았어요", success: false },
  expired: { message: "연결 시간이 지났어요. 다시 시도해 주세요.", success: false },
  setup: { message: "서버에 SmartThings 앱 설정이 없어요", success: false },
  "no-machines": { message: "이 계정에서 세탁기나 건조기를 찾지 못했어요", success: false },
  "no-account": { message: "그 계정을 찾지 못했어요. 페이지를 새로고침해 주세요.", success: false },
  "too-many": { message: `계정은 ${MAX_ACCOUNTS}개까지 연결할 수 있어요.`, success: false },
  plan: { message: "SmartThings 유료 플랜이 필요해요", success: false },
  error: { message: "연결하지 못했어요. 잠시 후 다시 시도해 주세요.", success: false },
} satisfies Record<string, NonNullable<Feedback>>;

const isSignInResult = (key: string): key is keyof typeof SIGN_IN_RESULTS => Object.hasOwn(SIGN_IN_RESULTS, key);

/**
 * The sign-in result in the address, read once and then removed so a reload
 * doesn't show it again. The panel only renders in the browser, after the admin
 * session is checked, so reading the address while rendering is safe.
 */
function useSignInResult(): Feedback {
  const [result] = useState<Feedback>(() => {
    const key = typeof window === "undefined" ? null : new URL(window.location.href).searchParams.get("smartthings");

    return key && isSignInResult(key) ? SIGN_IN_RESULTS[key] : null;
  });

  useEffect(() => {
    const url = new URL(window.location.href);

    if (!url.searchParams.has("smartthings")) return;

    url.searchParams.delete("smartthings");
    window.history.replaceState(null, "", url);
  }, []);

  return result;
}

type Feedback = { message: string; success: boolean } | null;

interface TokenPanelProps {
  poller: PollerStatus;
  onChanged: () => void;
}

/**
 * The SmartThings accounts the server reads with: each one's state, when its
 * token expires at the latest, a field for a new token, rename and remove; then
 * a form to add an account. Token inputs are uncontrolled and cleared right
 * after submit, so a token never lives in React state.
 */
export function TokenPanel({ poller, onChanged }: TokenPanelProps) {
  const canAdd = poller.accounts.length < MAX_ACCOUNTS;
  const signIn = useSignInResult();

  return (
    <section className="panel" aria-labelledby="token-title">
      <div className="panel-head">
        <h2 id="token-title">SmartThings</h2>
        <span className="status" data-state={poller.live ? "live" : "offline"}>
          <span className="status-dot" aria-hidden="true" />
          {poller.live ? "Live" : "Offline"}
        </span>
      </div>

      {poller.accounts.length === 0 && <p className="panel-note">연결된 계정이 없어요. 아래에서 토큰을 연결해 주세요.</p>}

      <ul className="accounts">
        {poller.accounts.map((account) => (
          <AccountItem key={account.id} account={account} oauthAvailable={poller.oauthAvailable} onChanged={onChanged} />
        ))}
      </ul>

      {signIn && (
        <p className={`feedback${signIn.success ? " success" : ""}`} role="status">
          {signIn.message}
        </p>
      )}

      {poller.oauthAvailable && canAdd && (
        <p>
          <a className="primary button-link" href={CONNECT_URL}>
            Samsung 계정으로 연결
          </a>
        </p>
      )}

      {canAdd ? (
        <AddAccount nextNumber={poller.accounts.length + 1} onChanged={onChanged} />
      ) : (
        <p className="panel-note">계정은 {MAX_ACCOUNTS}개까지 연결할 수 있어요.</p>
      )}

      <a className="text-link" href={TOKEN_PAGE} target="_blank" rel="noreferrer">
        토큰 발급
      </a>
    </section>
  );
}

/** Reads a token field, then clears the form so the token isn't kept in the page. */
function takeToken(form: HTMLFormElement): string {
  const token = String(new FormData(form).get("token") ?? "").trim();
  form.reset();

  return token;
}

/** A change to one account; each resolves to the message shown when it worked. */
type AccountAction = { action: "renew"; token: string } | { action: "rename"; name: string } | { action: "remove" };

async function runAccountAction(accountId: number, change: AccountAction): Promise<string> {
  switch (change.action) {
    case "renew":
      await unwrap(adminApi.connectToken({ token: change.token, accountId }));

      return "새 토큰을 연결했어요";
    case "rename":
      await unwrap(adminApi.renameAccount({ accountId, name: change.name.slice(0, MAX_ACCOUNT_NAME_LENGTH) }));

      return "이름을 바꿨어요";
    case "remove":
      await unwrap(adminApi.removeAccount({ accountId }));

      return "";
  }
}

interface AccountItemProps {
  account: AccountStatus;
  /** The server can connect accounts by Samsung sign-in, so a token account can switch to it. */
  oauthAvailable: boolean;
  onChanged: () => void;
}

function AccountItem({ account, oauthAvailable, onChanged }: AccountItemProps) {
  const now = useNow(30_000);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const warning =
    account.state === "expired"
      ? account.oauth
        ? "Samsung 연결이 끊겼어요. 다시 로그인해 주세요."
        : "토큰이 만료됐어요. 새 토큰을 연결해 주세요."
      : account.oauth
        ? null
        : tokenWarning(account.tokenExpiresBy, now);

  const inputId = `account-token-${account.id}`;

  const mutation = useMutation({
    mutationFn: (change: AccountAction) => runAccountAction(account.id, change),
    onSuccess: (message) => {
      setFeedback({ message, success: true });
      onChanged();
    },
    onError: (error) => setFeedback({ message: error.message, success: false }),
  });

  const busy = mutation.isPending;

  const renew = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const token = takeToken(event.currentTarget);

    if (!token) return;

    mutation.mutate({ action: "renew", token });
  };

  const rename = () => {
    const name = window.prompt("계정 이름", account.name)?.trim();

    if (!name || name === account.name) return;

    mutation.mutate({ action: "rename", name });
  };

  const remove = () => {
    if (!window.confirm(`${account.name} 계정을 삭제할까요? 이 계정으로만 읽던 기기는 연결이 끊겨요.`)) return;

    mutation.mutate({ action: "remove" });
  };

  return (
    <li className="account">
      <div className="account-head">
        <h3>{account.name}</h3>
        <span className="status" data-state={account.state === "connected" ? "live" : "offline"}>
          <span className="status-dot" aria-hidden="true" />
          {STATE_LABELS[account.state]}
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
          <dd>{account.tokenSetAt ? dateTime(account.tokenSetAt) : "—"}</dd>
        </div>
        {account.oauth ? (
          <div>
            <dt>변경 알림</dt>
            <dd>{account.events ? "실시간 (5분마다 확인)" : "준비 중 (1분마다 확인)"}</dd>
          </div>
        ) : (
          <div>
            <dt>늦어도 만료</dt>
            <dd>{account.tokenExpiresBy ? dateTime(account.tokenExpiresBy) : "—"}</dd>
          </div>
        )}
        <div>
          <dt>읽는 기기</dt>
          <dd>
            {account.machineCount}대 / 찾은 기기 {account.foundCount}대
          </dd>
        </div>
      </dl>

      {account.oauth ? (
        <a className="primary button-link" href={`${CONNECT_URL}?account=${account.id}`}>
          Samsung 다시 로그인
        </a>
      ) : (
        <form className="connect-form" onSubmit={renew}>
          <label className="visually-hidden" htmlFor={inputId}>
            {account.name} 새 SmartThings 토큰
          </label>
          <input
            id={inputId}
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
            {busy ? "확인 중…" : "갱신"}
          </button>
        </form>
      )}

      <div className="account-actions">
        {!account.oauth && oauthAvailable && (
          <a className="text-button" href={`${CONNECT_URL}?account=${account.id}`}>
            Samsung 로그인으로 바꾸기
          </a>
        )}
        <button type="button" className="text-button" onClick={rename} disabled={busy}>
          이름 바꾸기
        </button>
        <button type="button" className="text-button" onClick={remove} disabled={busy}>
          계정 삭제
        </button>
      </div>

      <p className={`feedback${feedback?.success ? " success" : ""}`} role="status" aria-live="polite">
        {feedback?.message}
      </p>
    </li>
  );
}

function AddAccount({ nextNumber, onChanged }: { nextNumber: number; onChanged: () => void }) {
  const [feedback, setFeedback] = useState<Feedback>(null);

  const add = useMutation({
    mutationFn: (request: TokenRequest) => unwrap(adminApi.connectToken(request)),
    onSuccess: () => {
      setFeedback({ message: "계정을 추가했어요", success: true });
      onChanged();
    },
    onError: (error) => setFeedback({ message: error.message, success: false }),
  });

  const busy = add.isPending;

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    const token = takeToken(form);

    if (!token) return;

    add.mutate({ token, ...(name && { name: name.slice(0, MAX_ACCOUNT_NAME_LENGTH) }) });
  };

  return (
    <form className="add-account" onSubmit={handleSubmit}>
      <h3>계정 추가</h3>
      <label className="visually-hidden" htmlFor="new-account-name">
        계정 이름
      </label>
      <input
        id="new-account-name"
        name="name"
        type="text"
        autoComplete="off"
        maxLength={MAX_ACCOUNT_NAME_LENGTH}
        placeholder={`이름 (비우면 계정 ${nextNumber})`}
      />
      <div className="connect-form">
        <label className="visually-hidden" htmlFor="new-account-token">
          새 계정의 SmartThings 토큰
        </label>
        <input
          id="new-account-token"
          name="token"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          maxLength={2048}
          placeholder="토큰"
        />
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "확인 중…" : "연결"}
        </button>
      </div>
      <p className={`feedback${feedback?.success ? " success" : ""}`} role="status" aria-live="polite">
        {feedback?.message}
      </p>
    </form>
  );
}
