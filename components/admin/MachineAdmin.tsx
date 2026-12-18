"use client";

import { useState } from "react";
import { useAdminDevices, useLayoutSave, useRelabel } from "@/hooks/useAdmin";
import { KIND_LABELS, MAINTENANCE_LABEL } from "@/lib/laundry/format";
import { linkDevice } from "@/lib/laundry/machines";
import { MAX_DEVICE_LABEL_LENGTH } from "@/lib/laundry/schemas";
import type { AdminDevicesResponse, AdminSlot, MachineKind } from "@/lib/laundry/types";
import { PencilIcon } from "../icons";
import { DeleteButton } from "./DeleteButton";
import { DeviceSelect } from "./DeviceSelect";

interface MachineAdminProps {
  kind: MachineKind;
  id: number;
  /** The title for a machine with no SmartThings name, such as "세탁기 1". */
  fallbackName: string;
  /** The machine was deleted: close its pop-up. */
  onDeleted: () => void;
  /** Saved or cancelled: back to the machine's details. */
  onDone: () => void;
}

/**
 * A machine's pop-up after 편집 (admin only), replacing the whole pop-up: its name with a
 * pencil to rename it in place, the 점검 중 switch at the far right, the SmartThings machine
 * it reads, and delete. Nothing is sent until 저장; 취소 drops the changes.
 */
export function MachineAdmin({ kind, id, fallbackName, onDeleted, onDone }: MachineAdminProps) {
  const devices = useAdminDevices(true);
  const data = devices.data;
  const slot = data?.slots.find((s) => s.kind === kind && s.id === id);

  if (!data || !slot)
    return (
      <>
        <div className="dialog-head">
          <h2 id="machine-detail-title">{fallbackName}</h2>
        </div>
        <p className="detail-note">{devices.isError ? devices.error.message : "불러오는 중…"}</p>
        <div className="machine-edit-foot">
          <span />
          <button type="button" className="secondary" onClick={onDone}>
            취소
          </button>
        </div>
      </>
    );

  return <MachineEditor data={data} slot={slot} fallbackName={fallbackName} onDeleted={onDeleted} onDone={onDone} />;
}

interface MachineEditorProps {
  data: AdminDevicesResponse;
  slot: AdminSlot;
  fallbackName: string;
  onDeleted: () => void;
  onDone: () => void;
}

/** The SmartThings name of a machine, or null for an unlinked or unnamed one. */
const labelOf = (data: AdminDevicesResponse, deviceId: string | null) =>
  deviceId === null ? null : (data.smartThings.find((machine) => machine.deviceId === deviceId)?.label ?? null);

function MachineEditor({ data, slot, fallbackName, onDeleted, onDone }: MachineEditorProps) {
  const save = useLayoutSave();
  const relabel = useRelabel();
  const [deviceId, setDeviceId] = useState(slot.deviceId);
  const [maintenance, setMaintenance] = useState(slot.maintenance);
  // The name typed for the linked machine; null keeps its SmartThings name.
  const [label, setLabel] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const index = data.slots.indexOf(slot);
  const savedLabel = labelOf(data, deviceId);
  const shownName = label ?? savedLabel ?? fallbackName;
  const busy = save.isPending || relabel.isPending;
  const name = `${slot.area} ${KIND_LABELS[slot.kind]} ${slot.name}`;
  const selectId = `machine-edit-device-${slot.kind}-${slot.id}`;

  const finishNaming = (value: string) => {
    const next = value.trim().slice(0, MAX_DEVICE_LABEL_LENGTH);

    setLabel(next && next !== savedLabel ? next : null);
    setNaming(false);
  };

  const submit = async () => {
    setError(null);

    try {
      if (deviceId !== slot.deviceId || maintenance !== slot.maintenance) {
        const relinked = linkDevice(data.slots, index, deviceId);

        await save.mutateAsync(relinked.map((s, i) => (i === index ? { ...s, maintenance } : s)));
      }

      if (label !== null && deviceId !== null) await relabel.mutateAsync({ deviceId, label });

      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "저장하지 못했어요.");
    }
  };

  const remove = () => {
    setError(null);
    save.mutate(data.slots.toSpliced(index, 1), {
      onSuccess: onDeleted,
      onError: (failure) => setError(failure.message),
    });
  };

  return (
    <section className="machine-edit" aria-label={`${name} 편집`}>
      <div className="dialog-head machine-edit-head">
        {naming ? (
          <>
            <h2 id="machine-detail-title" className="visually-hidden">
              {shownName}
            </h2>
            <input
              className="machine-edit-name"
              aria-label="SmartThings 이름"
              defaultValue={label ?? savedLabel ?? ""}
              maxLength={MAX_DEVICE_LABEL_LENGTH}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- the field appears because its pencil was just tapped.
              autoFocus
              onBlur={(event) => finishNaming(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") finishNaming(event.currentTarget.value);

                if (event.key !== "Escape") return;

                // Esc leaves the name as it was, without closing the pop-up.
                event.preventDefault();
                setNaming(false);
              }}
            />
          </>
        ) : (
          <div className="machine-edit-title">
            <h2 id="machine-detail-title">{shownName}</h2>
            <button
              type="button"
              className="icon-button small"
              disabled={deviceId === null || busy}
              aria-label="SmartThings 이름 바꾸기"
              title={deviceId === null ? "연결된 기기가 없어요" : "이름 바꾸기"}
              onClick={() => setNaming(true)}
            >
              <PencilIcon />
            </button>
          </div>
        )}

        <button
          type="button"
          className="maintenance-switch"
          aria-pressed={maintenance}
          disabled={busy}
          onClick={() => setMaintenance(!maintenance)}
        >
          {MAINTENANCE_LABEL}
        </button>
      </div>

      <div className="admin-field">
        <span className="setting-label" id={selectId}>
          연결된 기기
        </span>
        <DeviceSelect
          labelledBy={selectId}
          kind={slot.kind}
          value={deviceId}
          slots={data.slots}
          self={slot}
          smartThings={data.smartThings}
          disabled={busy}
          onChange={(next) => {
            setDeviceId(next);
            setLabel(null);
          }}
        />
      </div>

      {error && (
        <p className="feedback" role="alert">
          {error}
        </p>
      )}

      <div className="machine-edit-foot">
        <DeleteButton label={name} onConfirm={remove} disabled={busy} />
        <div className="machine-edit-buttons">
          <button type="button" className="secondary" disabled={busy} onClick={onDone}>
            취소
          </button>
          <button type="button" className="primary" disabled={busy} onClick={() => void submit()}>
            {busy ? "저장 중…" : "저장"}
          </button>
        </div>
      </div>
    </section>
  );
}
