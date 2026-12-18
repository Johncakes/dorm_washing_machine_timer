"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ListBox, ListBoxItem, type Selection } from "react-aria-components";
import { machinesOfKind } from "@/lib/laundry/machines";
import type { ListedMachine, MachineKind } from "@/lib/laundry/types";
import { CheckIcon, ChevronIcon } from "../icons";

interface DeviceSelectProps {
  /** The id of the element that names the list. */
  labelledBy: string;
  kind: MachineKind;
  value: string | null;
  smartThings: readonly ListedMachine[];
  disabled?: boolean;
  onChange: (deviceId: string | null) => void;
}

/** The key of "연결 안 함"; SmartThings device ids are UUIDs, so it can't clash. */
const NONE = "none";

/**
 * Picks the SmartThings machine a slot reads: a button showing the current choice that
 * opens a list below it in the pop-up (React Aria's ListBox: arrow keys, type to jump,
 * screen readers). Picking a row, Esc, or leaving the list closes it. Each row is the machine's name,
 * with its account in small grey text under it when there is more than one account.
 * Choosing a machine linked elsewhere moves it here.
 */
export function DeviceSelect({ labelledBy, kind, value, smartThings, disabled, onChange }: DeviceSelectProps) {
  const options = machinesOfKind(smartThings, kind);
  const listed = value === null || options.some((machine) => machine.deviceId === value);
  // With more than one account, each machine says which account(s) list it.
  const showAccounts = new Set(smartThings.flatMap((machine) => machine.accounts)).size > 1;

  const rows = [
    { key: NONE, name: "연결 안 함", meta: null },
    ...(!listed && value ? [{ key: value, name: "지금 어느 계정에도 없는 기기", meta: null }] : []),
    ...options.map((machine) => ({
      key: machine.deviceId,
      name: machine.label ?? `이름 없는 기기 (${machine.deviceId.slice(0, 4)})`,
      meta: showAccounts ? machine.accounts.join(", ") : null,
    })),
  ];

  const [open, setOpen] = useState(false);
  const listId = useId();
  const picker = useRef<HTMLDivElement>(null);

  // A tap anywhere else folds the list away. (Phones don't focus a tapped button, so blur alone can't tell.)
  // On the click, not the press: folding first would shrink the pop-up under the finger,
  // and the tap would land on the backdrop and close the whole pop-up.
  useEffect(() => {
    if (!open) return;

    const away = (event: MouseEvent) => {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false);
    };

    document.addEventListener("click", away);

    return () => document.removeEventListener("click", away);
  }, [open]);

  const current = rows.find((row) => row.key === (value ?? NONE)) ?? rows[0];

  const select = (keys: Selection) => {
    if (keys === "all") return;

    const [key] = keys;

    if (key === undefined) return;

    onChange(key === NONE ? null : String(key));
    setOpen(false);
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc and Tab only fold the list that the button inside opened.
    <div
      ref={picker}
      className="device-picker"
      role="group"
      aria-labelledby={labelledBy}
      onBlur={(event) => {
        // Tabbing to another control folds the list away. A tap on plain pop-up space also
        // blurs (to the pop-up itself); that one is left to the click handler above, so the
        // pop-up doesn't shrink under the finger before the tap lands.
        const next = event.relatedTarget;

        if (next && !event.currentTarget.contains(next) && next.matches("button, input, select, textarea, a[href], [role=option]"))
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;

        // Esc closes the list, not the pop-up around it.
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }}
    >
      <button
        type="button"
        className="device-picker-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-labelledby={labelledBy}
        aria-describedby={`${listId}-value`}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <span id={`${listId}-value`} className="device-option-text">
          <span className="device-option-name">{current?.name}</span>
          {current?.meta && <span className="device-option-meta">{current.meta}</span>}
        </span>
        <ChevronIcon />
      </button>

      {open && (
        <ListBox
          id={listId}
          aria-labelledby={labelledBy}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the list opens because its button was just pressed.
          autoFocus="first"
          className="device-list"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[value ?? NONE]}
          disabledKeys={disabled ? rows.map((row) => row.key) : []}
          onSelectionChange={select}
        >
          {rows.map((row) => (
            <ListBoxItem key={row.key} id={row.key} textValue={row.name} className="device-option">
              <span className="device-option-text">
                <span className="device-option-name">{row.name}</span>
                {row.meta && <span className="device-option-meta">{row.meta}</span>}
              </span>
              <span className="device-option-check" aria-hidden="true">
                <CheckIcon />
              </span>
            </ListBoxItem>
          ))}
        </ListBox>
      )}
    </div>
  );
}
