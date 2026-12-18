"use client";

import { useState } from "react";
import { type SlotRequest, useLayoutSave } from "@/hooks/useAdmin";
import { KIND_LABELS } from "@/lib/laundry/format";
import { type AreaName, MAX_SLOTS_PER_ROW, ROW_KINDS, linkDevice, rowSlots } from "@/lib/laundry/machines";
import type { AdminDevicesResponse, MachineKind } from "@/lib/laundry/types";
import { CloseIcon } from "../icons";
import { Modal } from "../Modal";
import { DeviceSelect } from "./DeviceSelect";

interface AddMachineDialogProps {
  area: AreaName | null;
  devices: AdminDevicesResponse | undefined;
  onClose: () => void;
}

/** + beside an area's name: a washer or dryer at the end of its row, linked to a SmartThings machine. */
export function AddMachineDialog({ area, devices, onClose }: AddMachineDialogProps) {
  return (
    <Modal open={area !== null} onClose={onClose} id="add-machine" labelledBy="add-machine-title">
      {area && devices && <AddMachine area={area} devices={devices} onClose={onClose} />}
    </Modal>
  );
}

interface AddMachineProps {
  area: AreaName;
  devices: AdminDevicesResponse;
  onClose: () => void;
}

function AddMachine({ area, devices, onClose }: AddMachineProps) {
  const full = (kind: MachineKind) => rowSlots(devices.slots, area, kind).length >= MAX_SLOTS_PER_ROW;
  const [kind, setKind] = useState<MachineKind>(() => ROW_KINDS.find((k) => !full(k)) ?? "washer");
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const save = useLayoutSave();

  const add = () => {
    const added: SlotRequest[] = [...devices.slots, { id: null, area, kind, name: "", deviceId: null, maintenance: false }];

    save.mutate(linkDevice(added, added.length - 1, deviceId), { onSuccess: onClose });
  };

  return (
    <div className="admin-form">
      <div className="dialog-head">
        <h2 id="add-machine-title">{area} 기기 추가</h2>
        <button type="button" className="icon-button" aria-label="닫기" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>

      <div className="setting">
        <span className="setting-label">종류</span>
        <div className="segmented" role="group" aria-label="종류">
          {ROW_KINDS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === kind}
              disabled={full(option)}
              title={full(option) ? `한 줄에 ${MAX_SLOTS_PER_ROW}대까지` : undefined}
              onClick={() => {
                setKind(option);
                setDeviceId(null);
              }}
            >
              {KIND_LABELS[option]}
            </button>
          ))}
        </div>
      </div>

      <div className="admin-field">
        <span className="setting-label" id="add-machine-device">
          SmartThings 기기
        </span>
        <DeviceSelect
          labelledBy="add-machine-device"
          kind={kind}
          value={deviceId}
          slots={devices.slots}
          smartThings={devices.smartThings}
          onChange={setDeviceId}
        />
      </div>

      <p className="feedback" role="alert">
        {save.error?.message}
      </p>

      <button type="button" className="primary" disabled={save.isPending || full(kind)} onClick={add}>
        {save.isPending ? "추가 중…" : `${KIND_LABELS[kind]} 추가`}
      </button>
    </div>
  );
}
