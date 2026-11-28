import { KIND_LABELS } from "@/lib/laundry/format";
import { areaOf } from "@/lib/laundry/machines";
import {
  type LogEntry,
  OUTAGE_LABELS,
  OUTCOME_LABELS,
  dateTime,
  duration,
  eventLabel,
  minutesBetween,
  timeOnly,
} from "@/lib/laundry/log-format";
import type { Cycle, Outage } from "@/lib/laundry/types";

interface LogListProps {
  entries: LogEntry[];
  /** Name the machine on each row. Off inside one machine's modal. */
  showMachine: boolean;
}

/** Cycles and gaps, newest first. Each cycle opens to show its timeline. */
export function LogList({ entries, showMachine }: LogListProps) {
  if (entries.length === 0) return <p className="empty">아직 기록이 없어요.</p>;

  return (
    <ol className="log" data-machine={showMachine || undefined}>
      {entries.map((entry) =>
        entry.type === "cycle" ? (
          <CycleRow key={`c-${entry.cycle.kind}-${entry.cycle.id}-${entry.at}`} cycle={entry.cycle} showMachine={showMachine} />
        ) : (
          <OutageRow key={`o-${entry.at}`} outage={entry.outage} showMachine={showMachine} />
        ),
      )}
    </ol>
  );
}

interface CycleRowProps {
  cycle: Cycle;
  showMachine: boolean;
}

function CycleRow({ cycle, showMachine }: CycleRowProps) {
  const end = cycle.endedAt ?? cycle.finishedAt;
  const minutes = minutesBetween(cycle.startedAt, end);

  return (
    <li className="log-row">
      <details>
        <summary>
          {showMachine && (
            <span className="log-machine">
              <small>{areaOf(cycle)}</small> {KIND_LABELS[cycle.kind]} {cycle.id}
            </span>
          )}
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
  showMachine: boolean;
}

function OutageRow({ outage, showMachine }: OutageRowProps) {
  return (
    <li className="log-row log-gap">
      {showMachine && <span className="log-machine">기록 없음</span>}
      <span className="log-time">
        {dateTime(outage.startedAt)} – {outage.endedAt ? timeOnly(outage.endedAt) : "지금"}
      </span>
      <span className="log-length" />
      <span className="log-outcome" data-outcome="gap">
        {OUTAGE_LABELS[outage.reason]}
      </span>
    </li>
  );
}
