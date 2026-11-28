"use client";

import { useState } from "react";
import { KIND_LABELS } from "@/lib/laundry/format";
import { MACHINES_PER_KIND, ROW_KINDS } from "@/lib/laundry/machines";
import {
  OUTAGE_LABELS,
  OUTCOME_LABELS,
  dateTime,
  duration,
  eventLabel,
  logEntries,
  minutesBetween,
  timeOnly,
} from "@/lib/laundry/log-format";
import type { Cycle, MachineKind, Outage } from "@/lib/laundry/types";

interface UsageLogProps {
  cycles: Cycle[];
  outages: Outage[];
  since: string;
}

/** A machine filter, or null for every machine. */
type Filter = { kind: MachineKind; id: number } | null;

const MACHINE_FILTERS = ROW_KINDS.toReversed().flatMap((kind) =>
  Array.from({ length: MACHINES_PER_KIND }, (_, i) => ({ kind, id: i + 1 })),
);

const sameMachine = (a: Filter, b: { kind: MachineKind; id: number }) => a !== null && a.kind === b.kind && a.id === b.id;

/**
 * Every use of every machine, newest first, with stretches of missing data in
 * between. Chips narrow it to one machine; each cycle opens to show its events.
 */
export function UsageLog({ cycles, outages, since }: UsageLogProps) {
  const [filter, setFilter] = useState<Filter>(null);
  const shown = filter ? cycles.filter((cycle) => sameMachine(filter, cycle)) : cycles;
  const entries = logEntries(shown, outages);

  return (
    <section className="panel" aria-labelledby="log-title">
      <div className="panel-head">
        <h2 id="log-title">사용 기록</h2>
        <span className="panel-note">{dateTime(since)} 이후</span>
      </div>

      <div className="chips" role="group" aria-label="기기 선택">
        <button type="button" className="chip" aria-pressed={filter === null} onClick={() => setFilter(null)}>
          전체
        </button>
        {MACHINE_FILTERS.map((machine) => (
          <button
            key={`${machine.kind}-${machine.id}`}
            type="button"
            className="chip"
            aria-pressed={sameMachine(filter, machine)}
            onClick={() => setFilter(machine)}
          >
            {KIND_LABELS[machine.kind]} {machine.id}
          </button>
        ))}
      </div>

      {entries.length === 0 ? (
        <p className="empty">아직 기록이 없어요.</p>
      ) : (
        <ol className="log">
          {entries.map((entry) =>
            entry.type === "cycle" ? (
              <CycleRow key={`c-${entry.cycle.kind}-${entry.cycle.id}-${entry.at}`} cycle={entry.cycle} />
            ) : (
              <OutageRow key={`o-${entry.at}`} outage={entry.outage} />
            ),
          )}
        </ol>
      )}
    </section>
  );
}

interface CycleRowProps {
  cycle: Cycle;
}

function CycleRow({ cycle }: CycleRowProps) {
  const end = cycle.endedAt ?? cycle.finishedAt;
  const minutes = minutesBetween(cycle.startedAt, end);

  return (
    <li className="log-row">
      <details>
        <summary>
          <span className="log-machine">
            {KIND_LABELS[cycle.kind]} {cycle.id}
          </span>
          <span className="log-time">
            {dateTime(cycle.startedAt)}
            {end && ` – ${timeOnly(end)}`}
          </span>
          <span className="log-length">{minutes !== null ? duration(minutes) : ""}</span>
          <span className="log-outcome" data-outcome={cycle.outcome}>
            {OUTCOME_LABELS[cycle.outcome]}
          </span>
          <span className="log-extra">
            {cycle.extendedMinutes > 0 && <span>+{cycle.extendedMinutes}분 연장</span>}
            {cycle.course && <span>코스 {cycle.course}</span>}
            {cycle.startedBeforeLog && <span>기록 전 시작</span>}
          </span>
        </summary>
        <ol className="events">
          {cycle.events.map((event, i) => (
            <li key={`${event.at}-${i}`} data-kind={event.kind}>
              <time dateTime={event.at}>{timeOnly(event.at)}</time>
              {eventLabel(event)}
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

interface OutageRowProps {
  outage: Outage;
}

function OutageRow({ outage }: OutageRowProps) {
  return (
    <li className="log-row log-gap">
      <span className="log-machine">기록 없음</span>
      <span className="log-time">
        {dateTime(outage.startedAt)} – {outage.endedAt ? timeOnly(outage.endedAt) : "지금"}
      </span>
      <span className="log-outcome" data-outcome="gap">
        {OUTAGE_LABELS[outage.reason]}
      </span>
    </li>
  );
}
