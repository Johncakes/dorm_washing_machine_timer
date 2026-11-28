import { KIND_LABELS } from "@/lib/laundry/format";
import { areaOf } from "@/lib/laundry/machines";
import { type LogEntry, OUTAGE_LABELS, byDay, changeText, timeOnly } from "@/lib/laundry/log-format";

interface LogListProps {
  entries: LogEntry[];
  /** Name the machine on each line. Off inside one machine's modal. */
  showMachine: boolean;
}

/** Every change, newest first, one line each, under a heading per day. Gaps in the data are lines too. */
export function LogList({ entries, showMachine }: LogListProps) {
  if (entries.length === 0) return <p className="empty">아직 기록이 없어요.</p>;

  return (
    <div className="log" data-machine={showMachine || undefined}>
      {byDay(entries).map(({ day, entries: dayEntries }) => (
        <section key={day} className="log-day">
          <h3 className="log-day-title">{day}</h3>
          <ol className="log-lines">
            {dayEntries.map((entry, i) => (
              <LogLine key={`${entry.at}-${i}`} entry={entry} showMachine={showMachine} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

interface LogLineProps {
  entry: LogEntry;
  showMachine: boolean;
}

function LogLine({ entry, showMachine }: LogLineProps) {
  if (entry.type === "gap") {
    const { outage } = entry;

    return (
      <li className="log-line" data-tone="gap">
        <time dateTime={outage.startedAt}>{timeOnly(outage.startedAt)}</time>
        {showMachine && <span className="log-machine">전체</span>}
        <span className="log-what">
          <span className="log-label">기록 없음</span>
          <span className="log-detail">
            {OUTAGE_LABELS[outage.reason]} · {outage.endedAt ? `${timeOnly(outage.endedAt)}까지` : "지금까지"}
          </span>
        </span>
      </li>
    );
  }

  const { cycle, event } = entry;
  const text = changeText(event, cycle);

  return (
    <li className="log-line" data-tone={text.tone}>
      <time dateTime={event.at}>{timeOnly(event.at)}</time>
      {showMachine && (
        <span className="log-machine">
          <small>{areaOf(cycle)}</small> {KIND_LABELS[cycle.kind]} {cycle.id}
        </span>
      )}
      <span className="log-what">
        <span className="log-label">{text.label}</span>
        {text.detail && <span className="log-detail">{text.detail}</span>}
      </span>
    </li>
  );
}
