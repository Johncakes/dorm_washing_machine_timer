"use client";

import { useState } from "react";
import { AREAS, type AreaName, areaOf } from "@/lib/laundry/machines";
import { dateTime, logEntries } from "@/lib/laundry/log-format";
import type { Cycle, Outage } from "@/lib/laundry/types";
import { LogList } from "./LogList";

interface AllLogsProps {
  cycles: Cycle[];
  outages: Outage[];
  since: string;
}

/** Every use of every machine, newest first, with the area on each row. Chips narrow it to one area. */
export function AllLogs({ cycles, outages, since }: AllLogsProps) {
  const [area, setArea] = useState<AreaName | null>(null);
  const shown = area ? cycles.filter((cycle) => areaOf(cycle) === area) : cycles;

  return (
    <section className="panel" aria-labelledby="log-title">
      <div className="panel-head">
        <h2 id="log-title">전체 기록</h2>
        <span className="panel-note">{dateTime(since)} 이후</span>
      </div>

      <div className="chips" role="group" aria-label="구역 선택">
        <button type="button" className="chip" aria-pressed={area === null} onClick={() => setArea(null)}>
          전체
        </button>
        {AREAS.map((option) => (
          <button key={option.name} type="button" className="chip" aria-pressed={area === option.name} onClick={() => setArea(option.name)}>
            {option.name} ({option.group})
          </button>
        ))}
      </div>

      <LogList entries={logEntries(shown, outages)} showMachine />
    </section>
  );
}
