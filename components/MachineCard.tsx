import { elapsedFraction, extensionLabel, isProblem, isSoon, isTimed, machineLabel, statusWord } from "@/lib/laundry/format";
import type { Machine, MachineKind } from "@/lib/laundry/types";
import { UnlinkIcon } from "./icons";

interface MachineCardProps {
  machine: Machine;
  kind: MachineKind;
}

/**
 * One square card: the machine number, the minutes left in blue while it runs, and a
 * short status word at the bottom ("02:35 종료", "곧 끝나요"). A free machine says
 * "사용 가능" in the middle instead, where a running one shows its minutes. Only a
 * machine finishing soon is filled; nothing on the card looks like a button.
 */
export function MachineCard({ machine, kind }: MachineCardProps) {
  const label = machineLabel(machine, kind);
  const elapsed = elapsedFraction(machine);
  const word = statusWord(machine);
  const extension = extensionLabel(machine) !== null ? machine.extendedMinutes : null;
  const free = machine.status === "ready";
  const tone = isProblem(machine) ? "problem" : null;

  return (
    <li className="card" data-status={machine.status} data-soon={isSoon(machine) || undefined} aria-label={label} title={label}>
      <span className="card-number">{machine.id}</span>

      {extension && (
        <span className="card-extra" aria-hidden="true">
          +{extension}분<span className="card-extra-word"> 추가</span>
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

      {free && word && (
        <span className="card-free">
          <span className="card-dot" aria-hidden="true" />
          {word}
        </span>
      )}

      {!free && word && (
        <span className="card-word" data-tone={tone ?? undefined}>
          {tone && <span className="card-dot" aria-hidden="true" />}
          {word}
        </span>
      )}

      {machine.status === "running" && elapsed !== null && <span className="card-progress" style={{ inlineSize: `${elapsed * 100}%` }} />}
    </li>
  );
}
