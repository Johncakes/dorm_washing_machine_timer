import { elapsedFraction, extensionLabel, isSoon, isTimed, machineLabel, statusTone, statusWord } from "@/lib/laundry/format";
import type { Machine, MachineKind } from "@/lib/laundry/types";
import { BellIcon, UnlinkIcon } from "./icons";

interface MachineCardProps {
  machine: Machine;
  kind: MachineKind;
  /** This browser gets a notification when the machine finishes. */
  alert?: boolean;
  /** Opens the machine's detail pop-up. */
  onOpen: () => void;
}

/**
 * One square card under a slim header bar (a neutral tone just off the card's) that
 * holds the status bubble (green free, blue in use, red needs checking) and the
 * machine number. Below it: the minutes left in blue while it
 * runs, and a short status word at the bottom left ("사용 가능", "2:35 PM 완료",
 * "연결 안 됨"; smaller with AM/PM times so they fit). "+8분 추가" and a bell sit at
 * the bar's right end while the cycle gained time or this browser waits for a
 * "finished" notification. Only running machines put
 * anything in the middle, so an empty middle reads as free. Only a machine
 * finishing soon is filled. Clicking any card opens its
 * details, unconnected ones included, so earlier uses stay viewable.
 */
export function MachineCard({ machine, kind, alert = false, onOpen }: MachineCardProps) {
  const label = machineLabel(machine, kind);
  const elapsed = elapsedFraction(machine);
  const word = statusWord(machine, kind);
  const extension = extensionLabel(machine) !== null ? machine.extendedMinutes : null;
  const tone = statusTone(machine);

  return (
    <li className="card" data-status={machine.status} data-soon={isSoon(machine) || undefined} title={label}>
      <span className="card-head">
        {tone && <span className="card-bubble" data-tone={tone} />}
        <span className="card-number">{machine.id}</span>
      </span>

      {(extension || alert) && (
        <span className="card-corner" aria-hidden="true">
          {alert && (
            <span className="card-alert">
              <BellIcon />
            </span>
          )}
          {extension && (
            <span className="card-extra">
              +{extension}분<span className="card-extra-word"> 추가</span>
            </span>
          )}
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

      {word && (
        <span className="card-word" data-tone={tone === "free" || tone === "problem" ? tone : undefined}>
          {word}
        </span>
      )}

      {machine.status === "running" && elapsed !== null && <span className="card-progress" style={{ inlineSize: `${elapsed * 100}%` }} />}

      {/* Covers the whole card, so anywhere on it opens the details. */}
      <button
        type="button"
        className="card-hit"
        aria-label={`${label}${alert ? ". 끝나면 알림" : ""}. 자세히 보기`}
        aria-haspopup="dialog"
        onClick={onOpen}
      />
    </li>
  );
}
