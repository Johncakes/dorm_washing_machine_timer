import { cardLines, elapsedFraction, extensionLabel, isSoon, isTimed, machineLabel, statusTone, statusWord } from "@/lib/laundry/format";
import type { Machine, MachineKind } from "@/lib/laundry/types";
import { UnlinkIcon } from "./icons";

interface MachineCardProps {
  machine: Machine;
  kind: MachineKind;
  /** The current time, for how recent the last use is. */
  now: number;
}

/**
 * One square card: the machine number, a status bubble in the top-right corner
 * (green free, blue in use, red needs checking), the minutes left in blue while it
 * runs or "사용 가능" when free, and a small timeline at the bottom: when the
 * current or last use started, its latest change, and when it ends or ended.
 * Phone-sized cards keep only the last line. Only a machine finishing soon is
 * filled; nothing on the card looks like a button.
 */
export function MachineCard({ machine, kind, now }: MachineCardProps) {
  const label = machineLabel(machine, kind);
  const elapsed = elapsedFraction(machine);
  const extension = extensionLabel(machine) !== null ? machine.extendedMinutes : null;
  const tone = statusTone(machine);
  const free = machine.status === "ready";
  const lines = cardLines(machine, now);
  // Problems and unconnected machines keep their single status word.
  const word = tone === "problem" ? statusWord(machine) : null;

  return (
    <li
      className="card"
      data-status={machine.status}
      data-soon={isSoon(machine) || undefined}
      data-lines={lines.length || undefined}
      aria-label={label}
      title={label}
    >
      <span className="card-number">{machine.id}</span>

      {(extension || tone) && (
        <span className="card-corner" aria-hidden="true">
          {extension && (
            <span className="card-extra">
              +{extension}분<span className="card-extra-word"> 추가</span>
            </span>
          )}
          {tone && <span className="card-bubble" data-tone={tone} />}
        </span>
      )}

      {isTimed(machine) && (
        <span className="card-time">
          {machine.remaining}
          <small>분</small>
        </span>
      )}

      {machine.status === "unknown" && (
        <span className="card-unlink">
          <UnlinkIcon />
        </span>
      )}

      {free && <span className="card-free">{statusWord(machine)}</span>}

      {lines.length > 0 && (
        <ol className="card-lines" aria-hidden="true">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      )}

      {word && (
        <span className="card-word" data-tone="problem">
          {word}
        </span>
      )}

      {machine.status === "running" && elapsed !== null && <span className="card-progress" style={{ inlineSize: `${elapsed * 100}%` }} />}
    </li>
  );
}
