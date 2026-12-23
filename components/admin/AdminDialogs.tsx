"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useCallback, useEffect } from "react";
import { useAdmin } from "@/hooks/useAdmin";
import { useAdminAlerts } from "@/hooks/useAdminAlerts";
import { adminStatusQuery, isNotAdmin, queryKeys } from "@/lib/laundry/queries";
import { BellIcon, CloseIcon, SignOutIcon } from "../icons";
import { Modal } from "../Modal";
import { LoginForm } from "./LoginForm";
import { TokenPanel } from "./TokenPanel";

interface DialogProps {
  open: boolean;
  onClose: () => void;
}

/** The dashboard's admin sign-in, as a pop-up. */
export function LoginDialog({ open, onClose }: DialogProps) {
  const { setAdmin } = useAdmin();

  return (
    <Modal open={open} onClose={onClose} id="admin-login" labelledBy="login-title">
      {open && (
        <LoginForm
          onClose={onClose}
          onSignedIn={() => {
            setAdmin(true);
            onClose();
          }}
        />
      )}
    </Modal>
  );
}

/** The SmartThings accounts the server reads with, opened from the Live pill once signed in. Signing out is here too. */
export function AccountsDialog({ open, onClose }: DialogProps) {
  return (
    <Modal open={open} onClose={onClose} id="accounts" labelledBy="accounts-title">
      {open && <Accounts onClose={onClose} />}
    </Modal>
  );
}

function Accounts({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { signedOut, signOut } = useAdmin();
  const alerts = useAdminAlerts();
  // Refreshed every 30 seconds while open (see `adminStatusQuery`).
  const status = useQuery(adminStatusQuery());
  const notAdmin = isNotAdmin(status.error);
  const error = status.isError && !notAdmin ? status.error.message : null;

  useEffect(() => {
    if (!notAdmin) return;

    signedOut();
    onClose();
  }, [notAdmin, signedOut, onClose]);

  /** A new or renewed account can read other machines: the status, the machine list and the board all change. */
  const reload = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.adminStatus });
    void queryClient.invalidateQueries({ queryKey: queryKeys.adminDevices });
    void queryClient.invalidateQueries({ queryKey: queryKeys.live });
  }, [queryClient]);

  return (
    <div className="accounts-dialog">
      <div className="dialog-head">
        <h2 id="accounts-title">SmartThings</h2>
        <button type="button" className="icon-button" aria-label="닫기" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>

      {error && (
        <p className="notice" role="status">
          {error}
        </p>
      )}
      {status.isPending && <p className="panel-note">불러오는 중…</p>}
      {status.data && <TokenPanel poller={status.data} onChanged={reload} embedded />}

      {alerts.error && (
        <p className="notice" role="status">
          {alerts.error}
        </p>
      )}

      <div className="accounts-foot">
        {alerts.supported && (
          <button type="button" className="bar-button" aria-pressed={alerts.on} disabled={alerts.busy} onClick={alerts.toggle}>
            <BellIcon filled={alerts.on} />
            알림
          </button>
        )}
        <Link className="bar-button" href="/admin/errors">
          오류 기록
        </Link>
        <button
          type="button"
          className="bar-button"
          onClick={() => {
            signOut();
            onClose();
          }}
        >
          <SignOutIcon />
          로그아웃
        </button>
      </div>
    </div>
  );
}
