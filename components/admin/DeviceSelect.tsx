"use client";

import { KIND_LABELS } from "@/lib/laundry/format";
import { machinesOfKind } from "@/lib/laundry/machines";
import type { AdminSlot, ListedMachine, MachineKind } from "@/lib/laundry/types";

interface DeviceSelectProps {
  id?: string;
  kind: MachineKind;
  value: string | null;
  /** The saved list, to say where else a machine is linked. */
  slots: readonly AdminSlot[];
  /** The slot this select is for, left out of "linked elsewhere"; none for a new one. */
  self?: AdminSlot;
  smartThings: readonly ListedMachine[];
  disabled?: boolean;
  onChange: (deviceId: string | null) => void;
}

/** Picks the SmartThings machine a slot reads; one already linked elsewhere says where (choosing it moves it here). */
export function DeviceSelect({ id, kind, value, slots, self, smartThings, disabled, onChange }: DeviceSelectProps) {
  const options = machinesOfKind(smartThings, kind);
  const listed = value === null || options.some((machine) => machine.deviceId === value);
  // With more than one account, each machine says which account(s) list it.
  const showAccounts = new Set(smartThings.flatMap((machine) => machine.accounts)).size > 1;

  const linkedElsewhere = (deviceId: string) => {
    const other = slots.find((slot) => slot.deviceId === deviceId && slot !== self);

    return other ? `${other.area} ${KIND_LABELS[other.kind]} ${other.name}` : null;
  };

  return (
    <select
      id={id}
      className="device-link"
      value={value ?? ""}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value || null)}
    >
      <option value="">연결 안 함</option>
      {!listed && value && <option value={value}>지금 어느 계정에도 없는 기기</option>}
      {options.map((machine) => {
        const elsewhere = linkedElsewhere(machine.deviceId);

        return (
          <option key={machine.deviceId} value={machine.deviceId}>
            {machine.label ?? `이름 없는 기기 (${machine.deviceId.slice(0, 4)})`}
            {showAccounts ? ` · ${machine.accounts.join(", ")}` : ""}
            {elsewhere ? ` (지금 ${elsewhere})` : ""}
          </option>
        );
      })}
    </select>
  );
}
