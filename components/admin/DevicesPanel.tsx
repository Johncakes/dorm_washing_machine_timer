"use client";

import { useEffect, useState } from "react";
import { adminApi } from "@/lib/laundry/api-client";
import { KIND_LABELS } from "@/lib/laundry/format";
import { AREAS, type AreaName, MAX_NAME_LENGTH, MAX_SLOTS_PER_ROW, ROW_KINDS, rowSlots } from "@/lib/laundry/machines";
import type { AdminDevicesResponse, AdminSlot, MachineKind, SmartThingsMachine } from "@/lib/laundry/types";

/** A slot being edited. New ones have no id until saved; `key` keeps React rows stable. */
type DraftSlot = Omit<AdminSlot, "id"> & { id: number | null; key: string };

let nextKey = 0;

const toDraft = (slots: readonly AdminSlot[]): DraftSlot[] => slots.map((slot) => ({ ...slot, key: `slot-${slot.kind}-${slot.id}` }));

/** A draft slot as it is sent to the server. */
const toRequest = (slot: DraftSlot) => ({
  id: slot.id,
  area: slot.area,
  kind: slot.kind,
  name: slot.name.trim(),
  deviceId: slot.deviceId,
  maintenance: slot.maintenance,
});

/** What gets saved, for telling whether anything changed. */
const snapshot = (slots: readonly DraftSlot[]) => JSON.stringify(slots.map(toRequest));

interface DevicesPanelProps {
  /** Bumped to reload the list, e.g. after a new token found other machines. */
  reload: number;
  onSaved: () => void;
  onSignedOut: () => void;
}

/**
 * The dashboard's machine list: for each area, add, remove or rename washers and
 * dryers, link each to a SmartThings machine, and put one under maintenance.
 * Nothing changes on the dashboard until "저장".
 */
export function DevicesPanel({ reload, onSaved, onSignedOut }: DevicesPanelProps) {
  const [draft, setDraft] = useState<DraftSlot[] | null>(null);
  const [saved, setSaved] = useState<AdminSlot[]>([]);
  const [smartThings, setSmartThings] = useState<SmartThingsMachine[]>([]);
  const [feedback, setFeedback] = useState<{ message: string; success: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const apply = (data: AdminDevicesResponse) => {
    setDraft(toDraft(data.slots));
    setSaved(data.slots);
    setSmartThings(data.smartThings);
  };

  useEffect(() => {
    let cancelled = false;

    void adminApi.devices().then((result) => {
      if (cancelled) return;

      if (result.ok) apply(result.data);
      else if (result.error.code === "NOT_ADMIN") onSignedOut();
      else setFeedback({ message: result.error.message, success: false });
    });

    return () => {
      cancelled = true;
    };
  }, [reload, onSignedOut]);

  if (!draft) return null;

  const dirty = snapshot(draft) !== snapshot(toDraft(saved));

  const update = (key: string, change: Partial<DraftSlot>) => {
    setFeedback(null);
    setDraft(draft.map((slot) => (slot.key === key ? { ...slot, ...change } : slot)));
  };

  const remove = (key: string) => {
    setFeedback(null);
    setDraft(draft.filter((slot) => slot.key !== key));
  };

  const add = (area: AreaName, kind: MachineKind) => {
    const row = rowSlots(draft, area, kind);
    // One past the highest number used as a name in this row, so a sixth machine is "6".
    const n = Math.max(row.length, ...row.map((slot) => Number(slot.name)).filter(Number.isInteger)) + 1;

    setFeedback(null);
    setDraft([...draft, { id: null, area, kind, name: String(n), deviceId: null, maintenance: false, key: `new-${nextKey++}` }]);
  };

  const save = async () => {
    setBusy(true);

    const result = await adminApi.saveDevices({ slots: draft.map(toRequest) });

    setBusy(false);

    if (result.ok) {
      apply(result.data);
      setFeedback({ message: "저장했어요", success: true });
      onSaved();
    } else if (result.error.code === "NOT_ADMIN") {
      onSignedOut();
    } else {
      setFeedback({ message: result.error.message, success: false });
    }
  };

  const revert = () => {
    setFeedback(null);
    setDraft(toDraft(saved));
  };

  return (
    <section className="panel" aria-labelledby="devices-title">
      <div className="panel-head">
        <h2 id="devices-title">기기</h2>
      </div>

      {smartThings.length === 0 && <p className="panel-note">SmartThings 토큰을 연결하면 기기를 연결할 수 있어요.</p>}

      {AREAS.map((area) => (
        <section key={area.name} className="device-area" aria-labelledby={`devices-${area.name}`}>
          <h3 className="device-area-title" id={`devices-${area.name}`}>
            {area.name}
            <small>({area.group})</small>
          </h3>

          <div className="device-kinds">
            {ROW_KINDS.map((kind) => {
              const row = rowSlots(draft, area.name, kind);

              return (
                <div key={kind} className="device-kind">
                  <h4 className="device-kind-title">{KIND_LABELS[kind]}</h4>
                  <ul className="device-edit-list">
                    {row.map((slot) => (
                      <DeviceRow
                        key={slot.key}
                        slot={slot}
                        smartThings={smartThings}
                        draft={draft}
                        onChange={(change) => update(slot.key, change)}
                        onRemove={() => remove(slot.key)}
                      />
                    ))}
                  </ul>
                  <button
                    type="button"
                    className="device-add"
                    disabled={row.length >= MAX_SLOTS_PER_ROW}
                    onClick={() => add(area.name, kind)}
                  >
                    + {KIND_LABELS[kind]} 추가
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <div className="device-actions">
        <p className={`feedback${feedback?.success ? " success" : ""}`} role="status" aria-live="polite">
          {feedback?.message ?? (dirty ? "저장하지 않은 변경이 있어요" : "")}
        </p>
        <button type="button" className="text-button" disabled={!dirty || busy} onClick={revert}>
          되돌리기
        </button>
        <button type="button" className="primary" disabled={!dirty || busy} onClick={() => void save()}>
          {busy ? "저장 중…" : "저장"}
        </button>
      </div>
    </section>
  );
}

interface DeviceRowProps {
  slot: DraftSlot;
  smartThings: readonly SmartThingsMachine[];
  draft: readonly DraftSlot[];
  onChange: (change: Partial<DraftSlot>) => void;
  onRemove: () => void;
}

/** One machine: its name, the SmartThings machine it reads, maintenance, and remove. */
function DeviceRow({ slot, smartThings, draft, onChange, onRemove }: DeviceRowProps) {
  const options = smartThings.filter((machine) => machine.kind === slot.kind);
  const listed = slot.deviceId === null || options.some((machine) => machine.deviceId === slot.deviceId);
  const nameId = `device-name-${slot.key}`;
  const linkId = `device-link-${slot.key}`;

  /** Where else a SmartThings machine is linked in the draft, if anywhere. */
  const linkedElsewhere = (deviceId: string) => {
    const other = draft.find((s) => s.deviceId === deviceId && s.key !== slot.key);

    return other ? `${other.area} ${KIND_LABELS[other.kind]} ${other.name}` : null;
  };

  return (
    <li className="device-edit" data-maintenance={slot.maintenance || undefined}>
      <label className="visually-hidden" htmlFor={nameId}>
        이름
      </label>
      <input
        id={nameId}
        className="device-name-input"
        value={slot.name}
        maxLength={MAX_NAME_LENGTH}
        required
        onChange={(event) => onChange({ name: event.target.value })}
      />

      <label className="visually-hidden" htmlFor={linkId}>
        SmartThings 기기
      </label>
      <select
        id={linkId}
        className="device-link"
        value={slot.deviceId ?? ""}
        onChange={(event) => onChange({ deviceId: event.target.value || null })}
      >
        <option value="">연결 안 함</option>
        {!listed && slot.deviceId && <option value={slot.deviceId}>지금 토큰에 없는 기기</option>}
        {options.map((machine) => {
          const elsewhere = linkedElsewhere(machine.deviceId);

          return (
            <option key={machine.deviceId} value={machine.deviceId} disabled={elsewhere !== null}>
              {machine.label ?? `이름 없는 기기 (${machine.deviceId.slice(0, 4)})`}
              {elsewhere ? ` (${elsewhere}에 연결됨)` : ""}
            </option>
          );
        })}
      </select>

      <label className="device-toggle">
        <input type="checkbox" checked={slot.maintenance} onChange={(event) => onChange({ maintenance: event.target.checked })} />
        점검 중
      </label>

      <button
        type="button"
        className="device-remove"
        aria-label={`${slot.area} ${KIND_LABELS[slot.kind]} ${slot.name} 삭제`}
        onClick={onRemove}
      >
        삭제
      </button>
    </li>
  );
}
