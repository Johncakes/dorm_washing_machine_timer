"use client";

import { useEffect, useState } from "react";
import { TrashIcon } from "@/components/icons";

interface DeleteButtonProps {
  /** What is deleted, for screen readers, e.g. "다산 세탁기 3". */
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
}

/** How long the armed "삭제" stays before it falls back to the bin. */
const ARMED_MS = 4000;

/**
 * A bin icon that deletes only on a second tap: the first turns it into a red
 * "삭제" button, which goes back to the bin after a few seconds or on blur.
 */
export function DeleteButton({ label, onConfirm, disabled }: DeleteButtonProps) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), ARMED_MS);

    return () => window.clearTimeout(timer);
  }, [armed]);

  return (
    <button
      type="button"
      className={armed ? "delete-confirm" : "icon-button danger"}
      disabled={disabled}
      aria-label={armed ? `${label} 삭제 확인` : `${label} 삭제`}
      title={armed ? "한 번 더 누르면 삭제" : "삭제"}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? "삭제" : <TrashIcon />}
    </button>
  );
}
