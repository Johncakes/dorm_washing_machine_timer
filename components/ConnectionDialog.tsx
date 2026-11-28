"use client";

import { useRef } from "react";
import type { Feedback } from "@/hooks/useLiveConnection";
import { CloseIcon } from "./icons";
import { Modal } from "./Modal";

interface ConnectionDialogProps {
  open: boolean;
  onClose: () => void;
  connected: boolean;
  connecting: boolean;
  disconnecting: boolean;
  feedback: Feedback | null;
  /** Resolves true once connected; the dialog then closes. */
  onConnect: (token: string) => Promise<boolean>;
  onDisconnect: () => void;
  onFeedback: (feedback: Feedback | null) => void;
}

const TOKEN_PAGE = "https://account.smartthings.com/tokens";

/**
 * Where the owner pastes a SmartThings token. The input is uncontrolled and cleared
 * right after submit, so the token never lives in React state.
 */
export function ConnectionDialog(props: ConnectionDialogProps) {
  const { open, onClose, connected, connecting, disconnecting, feedback, onConnect, onDisconnect, onFeedback } = props;
  const input = useRef<HTMLInputElement>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const field = input.current;

    if (!field) return;

    const token = field.value.trim();
    field.value = "";

    if (!token) {
      onFeedback({ message: "토큰을 입력해 주세요.", success: false });

      return;
    }

    if (await onConnect(token)) onClose();
  };

  return (
    <Modal open={open} onClose={onClose} id="connection-dialog" labelledBy="connection-title">
      <div className="dialog-head">
        <h2 id="connection-title">SmartThings</h2>
        <button type="button" className="icon-button" aria-label="닫기" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <form className="connect-form" onSubmit={handleSubmit}>
        <label className="visually-hidden" htmlFor="samsung-token">
          SmartThings 토큰
        </label>
        <input
          ref={input}
          id="samsung-token"
          name="token"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          maxLength={2048}
          placeholder="토큰"
        />
        <button className="primary" type="submit" disabled={connecting}>
          {connecting ? "확인 중…" : "연결"}
        </button>
      </form>
      <p className={`feedback${feedback?.success ? " success" : ""}`} role="status" aria-live="polite">
        {feedback?.message}
      </p>
      <div className="dialog-foot">
        <a href={TOKEN_PAGE} target="_blank" rel="noreferrer">
          토큰 발급
        </a>
        {connected && (
          <button type="button" className="text-button" disabled={disconnecting} onClick={onDisconnect}>
            연결 해제
          </button>
        )}
      </div>
    </Modal>
  );
}
