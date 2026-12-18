"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { adminApi } from "@/lib/laundry/api-client";
import { KIND_LABELS } from "@/lib/laundry/format";
import { AREAS, type AreaName, MAX_SLOTS_PER_ROW, ROW_KINDS, linkDevice, numberByPosition, rowSlots } from "@/lib/laundry/machines";
import { PencilIcon, PlusIcon, UndoIcon, WrenchIcon } from "@/components/icons";
import { DeleteButton } from "./DeleteButton";
import { adminDevicesQuery, isNotAdmin, queryKeys, unwrap } from "@/lib/laundry/queries";
import { MAX_DEVICE_LABEL_LENGTH } from "@/lib/laundry/schemas";
import type { AdminDevicesResponse, AdminSlot, DeviceRelabel, ListedMachine, MachineKind } from "@/lib/laundry/types";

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
  onSaved: () => void;
  onSignedOut: () => void;
}

/** Unsaved edits, and the server's list they were made on: new data from the server replaces them. */
interface Edit {
  base: AdminDevicesResponse;
  slots: DraftSlot[];
}

type Feedback = { message: string; success: boolean } | null;

/**
 * The dashboard's machine list: for each area, add or remove washers and dryers,
 * link each to a SmartThings machine, and put one under maintenance. Machines
 * are numbered by their place in the row, top to bottom. Nothing changes on the
 * dashboard until "저장".
 */
export function DevicesPanel({ onSaved, onSignedOut }: DevicesPanelProps) {
  const queryClient = useQueryClient();
  const devices = useQuery(adminDevicesQuery());
  const [edit, setEdit] = useState<Edit | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  // A load error stays shown until the list is edited, like any other feedback.
  const [dismissedErrorAt, setDismissedErrorAt] = useState(0);
  const signedOut = isNotAdmin(devices.error);

  useEffect(() => {
    if (signedOut) onSignedOut();
  }, [signedOut, onSignedOut]);

  const save = useMutation({
    mutationFn: (slots: DraftSlot[]) => unwrap(adminApi.saveDevices({ slots: slots.map(toRequest) })),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.adminDevices, data);
      setFeedback({ message: "저장했어요", success: true });
      onSaved();
    },
    onError: (error) => {
      if (isNotAdmin(error)) onSignedOut();
      else setFeedback({ message: error.message, success: false });
    },
  });

  // Renaming goes to SmartThings right away, apart from "저장"; unsaved edits to the list are kept.
  const relabel = useMutation({
    mutationFn: (body: DeviceRelabel) => unwrap(adminApi.relabelDevice(body)),
    onSuccess: (next) => {
      const previous = queryClient.getQueryData(queryKeys.adminDevices);

      setEdit((current) => (current && current.base === previous ? { ...current, base: next } : current));
      queryClient.setQueryData(queryKeys.adminDevices, next);
      setFeedback({ message: "SmartThings 이름을 바꿨어요", success: true });
    },
    onError: (error) => {
      if (isNotAdmin(error)) onSignedOut();
      else setFeedback({ message: error.message, success: false });
    },
  });

  const data = devices.data;

  if (!data) return null;

  const saved = data.slots;
  const smartThings = data.smartThings;
  const draft = edit?.base === data ? edit.slots : toDraft(saved);
  const busy = save.isPending || relabel.isPending;
  const dirty = snapshot(draft) !== snapshot(toDraft(saved));
  const loadError = devices.isError && !signedOut && devices.errorUpdatedAt !== dismissedErrorAt ? devices.error.message : null;
  const shown: Feedback = feedback ?? (loadError ? { message: loadError, success: false } : null);

  const clearFeedback = () => {
    setFeedback(null);
    setDismissedErrorAt(devices.errorUpdatedAt);
  };

  const change = (next: DraftSlot[]) => {
    clearFeedback();
    setEdit({ base: data, slots: numberByPosition(next) });
  };

  const update = (key: string, fields: Partial<DraftSlot>) =>
    change(draft.map((slot) => (slot.key === key ? { ...slot, ...fields } : slot)));

  /** Links a machine here, taking it from (or swapping with) any slot that had it. */
  const link = (key: string, deviceId: string | null) =>
    change(
      linkDevice(
        draft,
        draft.findIndex((slot) => slot.key === key),
        deviceId,
      ),
    );

  const remove = (key: string) => change(draft.filter((slot) => slot.key !== key));

  const add = (area: AreaName, kind: MachineKind) =>
    change([...draft, { id: null, area, kind, name: "", deviceId: null, maintenance: false, key: `new-${nextKey++}` }]);

  const revert = () => {
    clearFeedback();
    setEdit(null);
  };

  /** Asks for a new SmartThings name for a machine and sends it. */
  const rename = (machine: ListedMachine) => {
    const label = window
      .prompt("SmartThings 기기 이름", machine.label ?? "")
      ?.trim()
      .slice(0, MAX_DEVICE_LABEL_LENGTH);

    if (!label || label === machine.label) return;

    clearFeedback();
    relabel.mutate({ deviceId: machine.deviceId, label });
  };

  return (
    <section className="panel" aria-labelledby="devices-title">
      <div className="panel-head">
        <h2 id="devices-title">기기</h2>
      </div>

      {smartThings.length === 0 && <p className="panel-note">SmartThings 계정을 먼저 추가해 주세요</p>}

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
                  <div className="device-kind-head">
                    <h4 className="device-kind-title">
                      {KIND_LABELS[kind]} <span>{row.length}</span>
                    </h4>
                    <button
                      type="button"
                      className="icon-button small"
                      disabled={row.length >= MAX_SLOTS_PER_ROW}
                      onClick={() => add(area.name, kind)}
                      aria-label={`${area.name} ${KIND_LABELS[kind]} 추가`}
                      title={`${KIND_LABELS[kind]} 추가`}
                    >
                      <PlusIcon />
                    </button>
                  </div>
                  <ul className="device-edit-list">
                    {row.map((slot) => (
                      <DeviceRow
                        key={slot.key}
                        slot={slot}
                        smartThings={smartThings}
                        draft={draft}
                        busy={busy}
                        onRename={rename}
                        onLink={(deviceId) => link(slot.key, deviceId)}
                        onMaintenance={(maintenance) => update(slot.key, { maintenance })}
                        onRemove={() => remove(slot.key)}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {(dirty || shown) && (
        <div className="device-actions">
          <p className={`feedback${shown?.success ? " success" : ""}`} role="status" aria-live="polite">
            {shown?.message ?? "저장 안 됨"}
          </p>
          {dirty && (
            <>
              <button type="button" className="icon-button" disabled={busy} onClick={revert} aria-label="되돌리기" title="되돌리기">
                <UndoIcon />
              </button>
              <button type="button" className="primary" disabled={busy} onClick={() => save.mutate(draft)}>
                {busy ? "저장 중…" : "저장"}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

interface DeviceRowProps {
  slot: DraftSlot;
  smartThings: readonly ListedMachine[];
  draft: readonly DraftSlot[];
  busy: boolean;
  onRename: (machine: ListedMachine) => void;
  onLink: (deviceId: string | null) => void;
  onMaintenance: (maintenance: boolean) => void;
  onRemove: () => void;
}

/** One machine: its number, the SmartThings machine it reads (and renaming it there), maintenance, and remove. */
function DeviceRow({ slot, smartThings, draft, busy, onRename, onLink, onMaintenance, onRemove }: DeviceRowProps) {
  // Alphabetical, with numbers in order ("Washer 2" before "Washer 10"); machines without a name last.
  const options = smartThings
    .filter((machine) => machine.kind === slot.kind)
    .toSorted((a, b) =>
      a.label === null || b.label === null
        ? Number(a.label === null) - Number(b.label === null)
        : a.label.localeCompare(b.label, "ko", { numeric: true, sensitivity: "base" }),
    );

  const linked = options.find((machine) => machine.deviceId === slot.deviceId) ?? null;
  const listed = slot.deviceId === null || linked !== null;
  // With more than one account, each machine says which account(s) list it.
  const showAccounts = new Set(smartThings.flatMap((machine) => machine.accounts)).size > 1;
  const linkId = `device-link-${slot.key}`;

  /** Where else a SmartThings machine is linked in the draft, if anywhere. */
  const linkedElsewhere = (deviceId: string) => {
    const other = draft.find((s) => s.deviceId === deviceId && s.key !== slot.key);

    return other ? `${other.area} ${KIND_LABELS[other.kind]} ${other.name}` : null;
  };

  return (
    <li className="device-edit" data-maintenance={slot.maintenance || undefined}>
      <span className="device-number">{slot.name}</span>

      <label className="visually-hidden" htmlFor={linkId}>
        {KIND_LABELS[slot.kind]} {slot.name} SmartThings 기기
      </label>
      <select id={linkId} className="device-link" value={slot.deviceId ?? ""} onChange={(event) => onLink(event.target.value || null)}>
        <option value="">연결 안 함</option>
        {!listed && slot.deviceId && <option value={slot.deviceId}>지금 어느 계정에도 없는 기기</option>}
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

      <button
        type="button"
        className="icon-button device-rename"
        disabled={!linked || busy}
        aria-label={`${slot.area} ${KIND_LABELS[slot.kind]} ${slot.name} SmartThings 이름 바꾸기`}
        title="SmartThings 이름 바꾸기"
        onClick={() => linked && onRename(linked)}
      >
        <PencilIcon />
      </button>

      <button
        type="button"
        className="icon-button device-maintenance"
        aria-pressed={slot.maintenance}
        aria-label={`${slot.area} ${KIND_LABELS[slot.kind]} ${slot.name} 점검 중`}
        title="점검 중"
        onClick={() => onMaintenance(!slot.maintenance)}
      >
        <WrenchIcon />
      </button>

      <DeleteButton label={`${slot.area} ${KIND_LABELS[slot.kind]} ${slot.name}`} onConfirm={onRemove} />
    </li>
  );
}
