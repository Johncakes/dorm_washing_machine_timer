"use client";

import { useState } from "react";
import { KIND_LABELS } from "@/lib/laundry/format";
import { AREAS, type AreaName, LIVE_AREA, MACHINES_PER_KIND, ROW_KINDS, areaOf } from "@/lib/laundry/machines";
import { dateTime, logEntries, machineUse } from "@/lib/laundry/log-format";
import type { Cycle, MachineKind, Outage } from "@/lib/laundry/types";
import { CloseIcon } from "../icons";
import { Modal } from "../Modal";
import { LogList } from "./LogList";

interface DeviceLogsProps {
  cycles: Cycle[];
  outages: Outage[];
}

interface Selected {
  area: AreaName;
  kind: MachineKind;
  id: number;
}

/** Washers first, as people think of them. */
const KINDS: readonly MachineKind[] = ROW_KINDS.toReversed();

const NUMBERS = Array.from({ length: MACHINES_PER_KIND }, (_, i) => i + 1);

/**
 * Every machine of each area in a list, washers and dryers side by side. A row
 * shows how often the machine ran and when it last started; tapping it opens
 * that machine's log in a modal. Areas without connected machines are listed
 * but can't be opened.
 */
export function DeviceLogs({ cycles, outages }: DeviceLogsProps) {
  const [selected, setSelected] = useState<Selected | null>(null);

  const ownCycles = selected
    ? cycles.filter((cycle) => cycle.kind === selected.kind && cycle.id === selected.id && areaOf(cycle) === selected.area)
    : [];

  return (
    <section className="panel" aria-labelledby="devices-title">
      <div className="panel-head">
        <h2 id="devices-title">기기별 기록</h2>
        <span className="panel-note">최근 7일</span>
      </div>

      {AREAS.map((area) => {
        const connected = area.name === LIVE_AREA;
        const areaCycles = cycles.filter((cycle) => areaOf(cycle) === area.name);

        return (
          <div key={area.name} className="device-area">
            <h3 className="device-area-title">
              {area.name}
              <small>({area.group})</small>
            </h3>
            <div className="device-kinds">
              {KINDS.map((kind) => (
                <ul key={kind} className="device-list" aria-label={`${area.name} ${KIND_LABELS[kind]}`}>
                  {NUMBERS.map((id) => {
                    const use = machineUse(areaCycles, { kind, id });

                    return (
                      <li key={id}>
                        <button
                          type="button"
                          className="device-row"
                          disabled={!connected}
                          onClick={() => setSelected({ area: area.name, kind, id })}
                        >
                          <span className="device-name">
                            {KIND_LABELS[kind]} {id}
                          </span>
                          {!connected ? (
                            <span className="device-note">연결 안 됨</span>
                          ) : (
                            <>
                              {use.inUse && <span className="device-busy">사용 중</span>}
                              <span className="device-note">
                                {use.uses}회{use.lastStartedAt && ` · 마지막 ${dateTime(use.lastStartedAt)}`}
                              </span>
                            </>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ))}
            </div>
          </div>
        );
      })}

      <Modal open={selected !== null} onClose={() => setSelected(null)} id="device-log" labelledBy="device-log-title">
        {selected && (
          <>
            <div className="dialog-head">
              <h2 id="device-log-title">
                <small>{selected.area}</small> {KIND_LABELS[selected.kind]} {selected.id}
              </h2>
              <button type="button" className="icon-button" aria-label="닫기" onClick={() => setSelected(null)}>
                <CloseIcon />
              </button>
            </div>
            <p className="dialog-note">최근 7일 {ownCycles.length}회 사용</p>
            <LogList entries={logEntries(ownCycles, outages)} showMachine={false} />
          </>
        )}
      </Modal>
    </section>
  );
}
