"use client";

import { ListBox, ListBoxItem, type Selection } from "react-aria-components";
import { KIND_LABELS } from "@/lib/laundry/format";
import { machinesOfKind } from "@/lib/laundry/machines";
import type { AdminSlot, ListedMachine, MachineKind } from "@/lib/laundry/types";
import { CheckIcon } from "../icons";

interface DeviceSelectProps {
  /** The id of the element that names the list. */
  labelledBy: string;
  kind: MachineKind;
  value: string | null;
  /** The saved list, to say where else a machine is linked. */
  slots: readonly AdminSlot[];
  /** The slot this list is for, left out of "linked elsewhere"; none for a new one. */
  self?: AdminSlot;
  smartThings: readonly ListedMachine[];
  disabled?: boolean;
  onChange: (deviceId: string | null) => void;
}

/** The key of "연결 안 함"; SmartThings device ids are UUIDs, so it can't clash. */
const NONE = "none";

/**
 * Picks the SmartThings machine a slot reads, as a list in the pop-up (React Aria's
 * ListBox: arrow keys, type to jump, screen readers). Each row is the machine's name,
 * and under it, in small grey text, its account (with more than one) and where else
 * it is linked now (choosing it moves it here).
 */
export function DeviceSelect({ labelledBy, kind, value, slots, self, smartThings, disabled, onChange }: DeviceSelectProps) {
  const options = machinesOfKind(smartThings, kind);
  const listed = value === null || options.some((machine) => machine.deviceId === value);
  // With more than one account, each machine says which account(s) list it.
  const showAccounts = new Set(smartThings.flatMap((machine) => machine.accounts)).size > 1;

  const linkedElsewhere = (deviceId: string) => {
    const other = slots.find((slot) => slot.deviceId === deviceId && slot !== self);

    return other ? `지금 ${other.area} ${KIND_LABELS[other.kind]} ${other.name}` : null;
  };

  const rows = [
    { key: NONE, name: "연결 안 함", meta: null },
    ...(!listed && value ? [{ key: value, name: "지금 어느 계정에도 없는 기기", meta: null }] : []),
    ...options.map((machine) => ({
      key: machine.deviceId,
      name: machine.label ?? `이름 없는 기기 (${machine.deviceId.slice(0, 4)})`,
      meta: [showAccounts ? machine.accounts.join(", ") : null, linkedElsewhere(machine.deviceId)].filter(Boolean).join(" · ") || null,
    })),
  ];

  const select = (keys: Selection) => {
    if (keys === "all") return;

    const [key] = keys;

    if (key === undefined) return;

    onChange(key === NONE ? null : String(key));
  };

  return (
    <ListBox
      aria-labelledby={labelledBy}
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
  );
}
