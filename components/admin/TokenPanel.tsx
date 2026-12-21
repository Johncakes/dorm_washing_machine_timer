"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useNow } from "@/hooks/useNow";
import { adminApi } from "@/lib/laundry/api-client";
import { tokenWarning } from "@/lib/laundry/format";
import { unwrap } from "@/lib/laundry/queries";
import { Modal } from "@/components/Modal";
import { CloseIcon, KeyIcon, MachineIcon, PencilIcon, PlusIcon } from "@/components/icons";
import { DeleteButton } from "./DeleteButton";
import { MAX_ACCOUNTS, MAX_ACCOUNT_NAME_LENGTH } from "@/lib/laundry/schemas";
import type { AccountStatus, PollerStatus, TokenRequest } from "@/lib/laundry/types";

const TOKEN_PAGE = "https://account.smartthings.com/tokens";

const STATE_LABELS: Record<AccountStatus["state"], string> = {
  connected: "연결됨",
  expired: "연결 끊김",
  paused: "잠시 대기",
};

/** Samsung sign-in: renews `account` when given, otherwise adds one. From the dashboard it comes back to the dashboard. */
function connectUrl(from: "board" | undefined, account?: number): string {
  const params = new URLSearchParams();

  if (account !== undefined) params.set("account", String(account));

  if (from) params.set("from", from);

  const query = params.toString();

  return `/api/smartthings/connect${query ? `?${query}` : ""}`;
}

/** What came back from signing in to Samsung (`?smartthings=…`), as the message to show. */
const SIGN_IN_RESULTS = {
  connected: { message: "Samsung 계정을 연결했어요", success: true },
  denied: { message: "Samsung에서 연결을 허용하지 않았어요", success: false },
  expired: {
    message: "연결 시간이 지났어요. 다시 시도해 주세요.",
    success: false,
  },
  scope: { message: "SmartThings 앱 권한 설정이 맞지 않아요", success: false },
  setup: { message: "서버에 SmartThings 앱 설정이 없어요", success: false },
  "no-machines": {
    message: "이 계정에서 세탁기나 건조기를 찾지 못했어요",
    success: false,
  },
  "no-account": {
    message: "그 계정을 찾지 못했어요. 페이지를 새로고침해 주세요.",
    success: false,
  },
  "too-many": {
    message: `계정은 ${MAX_ACCOUNTS}개까지 연결할 수 있어요.`,
    success: false,
  },
  plan: { message: "SmartThings 유료 플랜이 필요해요", success: false },
  error: {
    message: "연결하지 못했어요. 잠시 후 다시 시도해 주세요.",
    success: false,
  },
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
  /** Shown in the dashboard's pop-up, which has its own title: Samsung sign-in comes back to the dashboard. */
  embedded?: boolean;
}

/**
 * The SmartThings accounts the server reads with: each one's state, how many
 * machines it reads, re-login (or a field for a new token), rename and remove;
 * then 계정 추가, which opens a choice of Samsung sign-in or a temporary token. Token inputs are uncontrolled and cleared right
 * after submit, so a token never lives in React state.
 */
export function TokenPanel({ poller, onChanged, embedded = false }: TokenPanelProps) {
  // A new token account being filled in, as the last row of the list.
  const [drafting, setDrafting] = useState(false);
  const canAdd = poller.accounts.length + (drafting ? 1 : 0) < MAX_ACCOUNTS;
  const signIn = useSignInResult();
  const from = embedded ? "board" : undefined;

  return (
    <section className="panel" aria-labelledby={embedded ? undefined : "token-title"}>
      {!embedded && (
        <div className="panel-head">
          <h2 id="token-title">SmartThings</h2>
        </div>
      )}

      {poller.accounts.length === 0 && !drafting && <p className="panel-note">연결된 계정이 없어요</p>}

      <ul className="accounts">
        {poller.accounts.map((account) => (
          <AccountItem key={account.id} account={account} oauthAvailable={poller.oauthAvailable} from={from} onChanged={onChanged} />
        ))}
        {drafting && (
          <AddAccount
            nextNumber={poller.accounts.length + 1}
            onAdded={() => {
              setDrafting(false);
              onChanged();
            }}
            onCancel={() => setDrafting(false)}
          />
        )}
      </ul>

      <AddAccountButton disabled={!canAdd} oauthAvailable={poller.oauthAvailable} from={from} onPickToken={() => setDrafting(true)} />

      {signIn && (
        <p className={`feedback${signIn.success ? " success" : ""}`} role="status">
          {signIn.message}
        </p>
      )}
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
      await unwrap(
        adminApi.renameAccount({
          accountId,
          name: change.name.slice(0, MAX_ACCOUNT_NAME_LENGTH),
        }),
      );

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
  from: "board" | undefined;
  onChanged: () => void;
}

function AccountItem({ account, oauthAvailable, from, onChanged }: AccountItemProps) {
  const now = useNow(30_000);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const warning =
    account.state === "expired"
      ? account.oauth
        ? "다시 로그인해 주세요"
        : "토큰이 만료됐어요"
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
    mutation.mutate({ action: "remove" });
  };

  const connected = account.state === "connected";

  return (
    <li className="account">
      <div className="account-head">
        <span
          className="status-dot"
          data-state={connected ? "live" : "offline"}
          role="img"
          aria-label={STATE_LABELS[account.state]}
          title={STATE_LABELS[account.state]}
        />
        <h3>{account.name}</h3>
        <button
          type="button"
          className="icon-button small"
          onClick={rename}
          disabled={busy}
          aria-label={`${account.name} 이름 바꾸기`}
          title="이름 바꾸기"
        >
          <PencilIcon />
        </button>

        <div className="account-tools">
          <DeleteButton label={account.name} onConfirm={remove} disabled={busy} />
        </div>
      </div>

      <p className="account-meta">
        <MachineIcon />
        <span>{account.machineCount}대</span>
        {!connected && !warning && <span className="account-state">{STATE_LABELS[account.state]}</span>}
      </p>

      {warning && (
        <p className="notice" role="status">
          {warning}
        </p>
      )}

      {account.oauth && (
        <a className="button-link account-relogin" href={connectUrl(from, account.id)}>
          다시 로그인
        </a>
      )}

      {!account.oauth && (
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

      {!account.oauth && oauthAvailable && (
        <a className="text-link" href={connectUrl(from, account.id)}>
          Samsung 로그인으로 바꾸기
        </a>
      )}

      <p className={`feedback${feedback?.success ? " success" : ""}`} role="status" aria-live="polite">
        {feedback?.message}
      </p>
    </li>
  );
}

interface AddAccountProps {
  nextNumber: number;
  onAdded: () => void;
  onCancel: () => void;
}

/** A new token account as a row of the list: its name, then the token. */
function AddAccount({ nextNumber, onAdded, onCancel }: AddAccountProps) {
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [name, setName] = useState(`계정 ${nextNumber}`);
  const tokenInput = useRef<HTMLInputElement>(null);

  useEffect(() => tokenInput.current?.focus(), []);

  const add = useMutation({
    mutationFn: (request: TokenRequest) => unwrap(adminApi.connectToken(request)),
    onSuccess: onAdded,
    onError: (error) => setFeedback({ message: error.message, success: false }),
  });

  const busy = add.isPending;

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const token = takeToken(event.currentTarget);

    if (!token) return;

    add.mutate({
      token,
      name: name.slice(0, MAX_ACCOUNT_NAME_LENGTH),
    });
  };

  const rename = () => {
    const next = window.prompt("계정 이름", name)?.trim();

    if (next) setName(next.slice(0, MAX_ACCOUNT_NAME_LENGTH));
  };

  return (
    <li className="account">
      <form className="add-account" onSubmit={handleSubmit}>
        <div className="account-head">
          <KeyIcon />
          <h3>{name}</h3>
          <button
            type="button"
            className="icon-button small"
            onClick={rename}
            disabled={busy}
            aria-label={`${name} 이름 바꾸기`}
            title="이름 바꾸기"
          >
            <PencilIcon />
          </button>
          <div className="account-tools">
            <button type="button" className="icon-button" onClick={onCancel} disabled={busy} aria-label="취소" title="취소">
              <CloseIcon />
            </button>
          </div>
        </div>
        <div className="connect-form">
          <label className="visually-hidden" htmlFor="new-account-token">
            새 계정의 SmartThings 토큰
          </label>
          <input
            ref={tokenInput}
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
        <a className="text-link" href={TOKEN_PAGE} target="_blank" rel="noreferrer">
          토큰 발급 ↗
        </a>
        <p className={`feedback${feedback?.success ? " success" : ""}`} role="status" aria-live="polite">
          {feedback?.message}
        </p>
      </form>
    </li>
  );
}

interface AddAccountButtonProps {
  /** Already at the most accounts the server reads with. */
  disabled: boolean;
  oauthAvailable: boolean;
  from: "board" | undefined;
  /** 임시 토큰 연결 was picked: add a token row to the list. */
  onPickToken: () => void;
}

/** 계정 추가: a pop-up that offers Samsung sign-in (the main way) or a temporary token. */
function AddAccountButton({ disabled, oauthAvailable, from, onPickToken }: AddAccountButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="primary with-icon"
        onClick={() => setOpen(true)}
        disabled={disabled}
        title={disabled ? `계정은 ${MAX_ACCOUNTS}개까지` : undefined}
      >
        <PlusIcon />
        계정 추가
      </button>

      <Modal open={open} onClose={() => setOpen(false)} id="add-account" labelledBy="add-account-title">
        <div className="dialog-head">
          <h2 id="add-account-title">계정 추가</h2>
          <button type="button" className="icon-button" aria-label="닫기" onClick={() => setOpen(false)}>
            <CloseIcon />
          </button>
        </div>

        <div className="add-choices">
          {oauthAvailable ? (
            <a className="add-choice" href={connectUrl(from)}>
              <strong>삼성 계정 연결</strong>
              <span>기본 설정</span>
            </a>
          ) : (
            <div className="add-choice" aria-disabled="true">
              <strong>삼성 계정 연결</strong>
              <span>SmartThings 콘솔 페이지에서 앱 등록해주세요.</span>
            </div>
          )}
          <button
            type="button"
            className="add-choice"
            onClick={() => {
              setOpen(false);
              onPickToken();
            }}
          >
            <strong>임시 토큰 연결</strong>
            <span>24시간 임시용</span>
          </button>
        </div>
      </Modal>
    </>
  );
}
