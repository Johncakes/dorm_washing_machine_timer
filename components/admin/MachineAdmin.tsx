"use client";

import { useState } from "react";
import { useAdminDevices, useLayoutSave, useRelabel } from "@/hooks/useAdmin";
import { KIND_LABELS } from "@/lib/laundry/format";
import { linkDevice } from "@/lib/laundry/machines";
import { MAX_DEVICE_LABEL_LENGTH } from "@/lib/laundry/schemas";
import type { MachineKind } from "@/lib/laundry/types";
import { PencilIcon, WrenchIcon } from "../icons";
import { DeleteButton } from "./DeleteButton";
import { DeviceSelect } from "./DeviceSelect";

interface MachineAdminProps {
  kind: MachineKind;
  id: number;
  /** The machine was deleted: close its pop-up. */
  onDeleted: () => void;
}

type Feedback = { message: string; success: boolean } | null;

/**
 * Admin tools at the top of a machine's pop-up: the SmartThings machine it reads (and
 * renaming it there), maintenance, and delete. Each change is saved right away.
 */
export function MachineAdmin({ kind, id, onDeleted }: MachineAdminProps) {
  const devices = useAdminDevices(true);
  const save = useLayoutSave();
  const relabel = useRelabel();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const data = devices.data;

  if (!data) return devices.isError ? <p className="detail-note detail-warning">{devices.error.message}</p> : null;

  const index = data.slots.findIndex((slot) => slot.kind === kind && slot.id === id);
  const slot = data.slots[index];

  if (!slot) return null;

  const busy = save.isPending || relabel.isPending;
  const linked = data.smartThings.find((machine) => machine.deviceId === slot.deviceId) ?? null;
  const name = `${slot.area} ${KIND_LABELS[kind]} ${slot.name}`;
  const selectId = `machine-admin-device-${kind}-${id}`;

  const report = (message: string) => ({
    onSuccess: () => setFeedback({ message, success: true }),
    onError: (error: Error) => setFeedback({ message: error.message, success: false }),
  });

  const link = (deviceId: string | null) => {
    setFeedback(null);
    save.mutate(linkDevice(data.slots, index, deviceId), report(deviceId ? "연결했어요" : "연결을 끊었어요"));
  };

  const toggleMaintenance = () => {
    setFeedback(null);
    save.mutate(
      data.slots.map((s, i) => (i === index ? { ...s, maintenance: !slot.maintenance } : s)),
      report(slot.maintenance ? "점검을 끝냈어요" : "점검 중으로 바꿨어요"),
    );
  };

  const remove = () => {
    setFeedback(null);
    save.mutate(data.slots.toSpliced(index, 1), {
      onSuccess: onDeleted,
      onError: (error) => setFeedback({ message: error.message, success: false }),
    });
  };

  const rename = () => {
    if (!linked) return;

    const label = window
      .prompt("SmartThings 기기 이름", linked.label ?? "")
      ?.trim()
      .slice(0, MAX_DEVICE_LABEL_LENGTH);

    if (!label || label === linked.label) return;

    setFeedback(null);
    relabel.mutate({ deviceId: linked.deviceId, label }, report("SmartThings 이름을 바꿨어요"));
  };

  return (
    <section className="machine-admin" aria-label="관리">
      <label className="visually-hidden" htmlFor={selectId}>
        {name} SmartThings 기기
      </label>
      <div className="machine-admin-device">
        <DeviceSelect
          id={selectId}
          kind={kind}
          value={slot.deviceId}
          slots={data.slots}
          self={slot}
          smartThings={data.smartThings}
          disabled={busy}
          onChange={link}
        />
        <button
          type="button"
          className="icon-button"
          disabled={!linked || busy}
          aria-label={`${name} SmartThings 이름 바꾸기`}
          title="SmartThings 이름 바꾸기"
          onClick={rename}
        >
          <PencilIcon />
        </button>
      </div>

      <div className="machine-admin-actions">
        <button
          type="button"
          className="machine-admin-toggle with-icon"
          aria-pressed={slot.maintenance}
          disabled={busy}
          onClick={toggleMaintenance}
        >
          <WrenchIcon />
          점검 중
        </button>
        <DeleteButton label={name} onConfirm={remove} disabled={busy} />
      </div>

      {feedback && (
        <p className={`feedback${feedback.success ? " success" : ""}`} role="status" aria-live="polite">
          {feedback.message}
        </p>
      )}
    </section>
  );
}
