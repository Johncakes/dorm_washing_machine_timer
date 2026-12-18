"use client";

import { useState } from "react";
import { useAdminDevices, useLayoutSave, useRelabel } from "@/hooks/useAdmin";
import { KIND_LABELS, MAINTENANCE_LABEL } from "@/lib/laundry/format";
import { linkDevice } from "@/lib/laundry/machines";
import { MAX_DEVICE_LABEL_LENGTH } from "@/lib/laundry/schemas";
import type { MachineKind } from "@/lib/laundry/types";
import { DeleteButton } from "./DeleteButton";
import { DeviceSelect } from "./DeviceSelect";

interface MachineAdminProps {
  kind: MachineKind;
  id: number;
  /** The machine was deleted: close its pop-up. */
  onDeleted: () => void;
  /** 완료: back to the machine's details. */
  onDone: () => void;
}

type Feedback = { message: string; success: boolean } | null;

/**
 * A machine's pop-up after 편집: its SmartThings name (renamed in the SmartThings app),
 * the SmartThings machine it reads, maintenance, and delete. Each change is saved right away.
 */
export function MachineAdmin({ kind, id, onDeleted, onDone }: MachineAdminProps) {
  const devices = useAdminDevices(true);
  const save = useLayoutSave();
  const relabel = useRelabel();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const data = devices.data;

  if (!data) return <p className="detail-note">{devices.isError ? devices.error.message : "불러오는 중…"}</p>;

  const index = data.slots.findIndex((slot) => slot.kind === kind && slot.id === id);
  const slot = data.slots[index];

  if (!slot) return null;

  const busy = save.isPending || relabel.isPending;
  const linked = data.smartThings.find((machine) => machine.deviceId === slot.deviceId) ?? null;
  const name = `${slot.area} ${KIND_LABELS[kind]} ${slot.name}`;
  const prefix = `machine-edit-${kind}-${id}`;

  const report = (message: string) => ({
    onSuccess: () => setFeedback({ message, success: true }),
    onError: (error: Error) => setFeedback({ message: error.message, success: false }),
  });

  const link = (deviceId: string | null) => {
    setFeedback(null);
    save.mutate(linkDevice(data.slots, index, deviceId), report(deviceId ? "연결했어요" : "연결을 끊었어요"));
  };

  const setMaintenance = (maintenance: boolean) => {
    if (maintenance === slot.maintenance) return;

    setFeedback(null);
    save.mutate(
      data.slots.map((s, i) => (i === index ? { ...s, maintenance } : s)),
      report(maintenance ? "점검 중으로 바꿨어요" : "점검을 끝냈어요"),
    );
  };

  const remove = () => {
    setFeedback(null);
    save.mutate(data.slots.toSpliced(index, 1), {
      onSuccess: onDeleted,
      onError: (error) => setFeedback({ message: error.message, success: false }),
    });
  };

  const rename = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const label = String(new FormData(event.currentTarget).get("label") ?? "")
      .trim()
      .slice(0, MAX_DEVICE_LABEL_LENGTH);

    if (!linked || !label || label === linked.label) return;

    setFeedback(null);
    relabel.mutate({ deviceId: linked.deviceId, label }, report("SmartThings 이름을 바꿨어요"));
  };

  return (
    <section className="machine-edit" aria-label={`${name} 편집`}>
      <div className="admin-field">
        <label className="setting-label" htmlFor={`${prefix}-label`}>
          SmartThings 이름
        </label>
        {/* Keyed by the name, so a new name from the server replaces what was typed. */}
        <form key={`${linked?.deviceId}-${linked?.label}`} className="connect-form" onSubmit={rename}>
          <input
            id={`${prefix}-label`}
            name="label"
            defaultValue={linked?.label ?? ""}
            placeholder={linked ? "이름" : "연결된 기기가 없어요"}
            maxLength={MAX_DEVICE_LABEL_LENGTH}
            required
            disabled={!linked || busy}
          />
          <button className="primary" type="submit" disabled={!linked || busy}>
            저장
          </button>
        </form>
      </div>

      <div className="admin-field">
        <label className="setting-label" htmlFor={`${prefix}-device`}>
          연결된 기기
        </label>
        <DeviceSelect
          id={`${prefix}-device`}
          kind={kind}
          value={slot.deviceId}
          slots={data.slots}
          self={slot}
          smartThings={data.smartThings}
          disabled={busy}
          onChange={link}
        />
      </div>

      <div className="setting">
        <span className="setting-label">{MAINTENANCE_LABEL}</span>
        <div className="segmented" role="group" aria-label={MAINTENANCE_LABEL}>
          <button type="button" aria-pressed={!slot.maintenance} disabled={busy} onClick={() => setMaintenance(false)}>
            끄기
          </button>
          <button type="button" aria-pressed={slot.maintenance} disabled={busy} onClick={() => setMaintenance(true)}>
            켜기
          </button>
        </div>
      </div>

      {feedback && (
        <p className={`feedback${feedback.success ? " success" : ""}`} role="status" aria-live="polite">
          {feedback.message}
        </p>
      )}

      <div className="machine-edit-foot">
        <DeleteButton label={name} onConfirm={remove} disabled={busy} />
        <button type="button" className="primary" onClick={onDone}>
          완료
        </button>
      </div>
    </section>
  );
}
