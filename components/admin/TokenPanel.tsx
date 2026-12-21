"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNow } from "@/hooks/useNow";
import { adminApi } from "@/lib/laundry/api-client";
import { tokenWarning } from "@/lib/laundry/format";
import { unwrap } from "@/lib/laundry/queries";
import { MachineIcon, PencilIcon, PlusIcon } from "@/components/icons";
import { DeleteButton } from "./DeleteButton";
import { MAX_ACCOUNTS, MAX_ACCOUNT_NAME_LENGTH } from "@/lib/laundry/schemas";
import type { AccountStatus, PollerStatus } from "@/lib/laundry/types";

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
 * machines it reads, re-login, rename and remove; then 계정 추가, which signs in
 * to Samsung. An account left from a pasted token can only switch to Samsung
 * sign-in or be removed.
 */
export function TokenPanel({ poller, onChanged, embedded = false }: TokenPanelProps) {
  const canAdd = poller.accounts.length < MAX_ACCOUNTS;
  const signIn = useSignInResult();
  const from = embedded ? "board" : undefined;

  return (
    <section className="panel" aria-labelledby={embedded ? undefined : "token-title"}>
      {!embedded && (
        <div className="panel-head">
          <h2 id="token-title">SmartThings</h2>
        </div>
      )}

      {poller.accounts.length === 0 && <p className="panel-note">연결된 계정이 없어요</p>}

      <ul className="accounts">
        {poller.accounts.map((account) => (
          <AccountItem key={account.id} account={account} oauthAvailable={poller.oauthAvailable} from={from} onChanged={onChanged} />
        ))}
      </ul>

      <AddAccountButton disabled={!canAdd} oauthAvailable={poller.oauthAvailable} from={from} />

      {signIn && (
        <p className={`feedback${signIn.success ? " success" : ""}`} role="status">
          {signIn.message}
        </p>
      )}
    </section>
  );
}

/** A change to one account; each resolves to the message shown when it worked. */
type AccountAction = { action: "rename"; name: string } | { action: "remove" };

async function runAccountAction(accountId: number, change: AccountAction): Promise<string> {
  switch (change.action) {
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
  /** The server can connect accounts by Samsung sign-in, so an old token account can switch to it. */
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

  const mutation = useMutation({
    mutationFn: (change: AccountAction) => runAccountAction(account.id, change),
    onSuccess: (message) => {
      setFeedback({ message, success: true });
      onChanged();
    },
    onError: (error) => setFeedback({ message: error.message, success: false }),
  });

  const busy = mutation.isPending;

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

      {!account.oauth && oauthAvailable && (
        <a className="button-link account-relogin" href={connectUrl(from, account.id)}>
          Samsung 로그인으로 바꾸기
        </a>
      )}

      <p className={`feedback${feedback?.success ? " success" : ""}`} role="status" aria-live="polite">
        {feedback?.message}
      </p>
    </li>
  );
}

interface AddAccountButtonProps {
  /** Already at the most accounts the server reads with. */
  disabled: boolean;
  oauthAvailable: boolean;
  from: "board" | undefined;
}

/** 계정 추가: signs in to Samsung. Without the SmartThings app set up on the server it can't. */
function AddAccountButton({ disabled, oauthAvailable, from }: AddAccountButtonProps) {
  if (!disabled && oauthAvailable)
    return (
      <a className="button-link primary with-icon" href={connectUrl(from)}>
        <PlusIcon />
        계정 추가
      </a>
    );

  return (
    <button
      type="button"
      className="primary with-icon"
      disabled
      title={disabled ? `계정은 ${MAX_ACCOUNTS}개까지` : "서버에 SmartThings 앱 설정이 없어요"}
    >
      <PlusIcon />
      계정 추가
    </button>
  );
}
