import { elapsedFraction, extensionLabel, finishTime, isSoon, isTimed, machineLabel, statusTone, statusWord } from "@/lib/laundry/format";
import type { Machine, MachineKind } from "@/lib/laundry/types";
import { UnlinkIcon } from "./icons";

interface MachineCardProps {
  machine: Machine;
  kind: MachineKind;
  /** Opens the machine's detail pop-up. Unconnected machines have none. */
  onOpen: () => void;
}

/**
 * One square card: the machine number, a status bubble in the top-right corner
 * (green free, blue in use, red needs checking), the minutes left in blue while it
 * runs, and a short status word at the bottom ("02:35 완료 예상"; "02:35 완료" on phone-sized cards). A free
 * machine says "사용 가능" in the middle instead, where a running one shows its
 * minutes. Only a machine finishing soon is filled. Clicking a connected card opens
 * its details.
 */
export function MachineCard({ machine, kind, onOpen }: MachineCardProps) {
  const label = machineLabel(machine, kind);
  const elapsed = elapsedFraction(machine);
  const word = statusWord(machine);
  const extension = extensionLabel(machine) !== null ? machine.extendedMinutes : null;
  const tone = statusTone(machine);
  const free = machine.status === "ready";
  const finish = machine.status === "running" ? finishTime(machine) : null;

  return (
    <li className="card" data-status={machine.status} data-soon={isSoon(machine) || undefined} title={label}>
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

      {free && word && <span className="card-free">{word}</span>}

      {!free && word && (
        <span className="card-word" data-tone={tone === "problem" ? "problem" : undefined}>
          {finish ? (
            <>
              {finish} 완료<span className="card-word-optional"> 예상</span>
            </>
          ) : (
            word
          )}
        </span>
      )}

      {machine.status === "running" && elapsed !== null && <span className="card-progress" style={{ inlineSize: `${elapsed * 100}%` }} />}

      {machine.status === "unknown" ? (
        <span className="visually-hidden">{label}</span>
      ) : (
        // Covers the whole card, so anywhere on it opens the details.
        <button type="button" className="card-hit" aria-label={`${label}. 자세히 보기`} aria-haspopup="dialog" onClick={onOpen} />
      )}
    </li>
  );
}
