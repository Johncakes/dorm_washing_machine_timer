import {
  STATUS_LABELS,
  elapsedFraction,
  extensionLabel,
  isSoon,
  isTimed,
  machineLabel,
  statusTone,
  statusWord,
} from "@/lib/laundry/format";
import type { Machine, MachineKind } from "@/lib/laundry/types";
import { BellIcon, UnlinkIcon } from "./icons";

/** The end of a running machine's status word ("2:35 PM 완료"), dropped on small cards. */
const FINISH_SUFFIX = " 완료";

interface MachineCardProps {
  machine: Machine;
  kind: MachineKind;
  /** This browser gets a notification when the machine finishes. */
  alert?: boolean;
  /** Opens the machine's detail pop-up. */
  onOpen: () => void;
}

/**
 * One square card. A slim header bar across its top edge gives the machine number on
 * the left (the row label already names the kind) and its status word on the right
 * ("사용 가능", "2:35 PM 완료", "세탁물 있음", "연결 안 됨"; small cards drop
 * "완료", the blue bar already says it is running), coloured by status:
 * green free, blue in use, grey paused, red needs checking. Below it, only running
 * machines put anything in the middle (the minutes left in blue), so an empty body
 * reads as free. "+8분 추가" and a bell (this browser waits for a "finished"
 * notification) sit under the header on the right. Only a machine finishing soon is
 * filled. Clicking any card opens its details, unconnected ones included, so
 * earlier uses stay viewable.
 */
export function MachineCard({ machine, kind, alert = false, onOpen }: MachineCardProps) {
  const label = machineLabel(machine, kind);
  const elapsed = elapsedFraction(machine);
  const word = statusWord(machine, kind) ?? STATUS_LABELS[machine.status];
  const finishing = machine.status === "running" && word.endsWith(FINISH_SUFFIX);
  const extension = extensionLabel(machine) !== null ? machine.extendedMinutes : null;
  const tone = statusTone(machine);

  return (
    <li className="card" data-status={machine.status} data-soon={isSoon(machine) || undefined} title={label}>
      <span className="card-head" data-tone={tone ?? undefined}>
        <span className="card-name">{machine.id}</span>
        <span className="card-word">
          {finishing ? (
            <>
              {word.slice(0, -FINISH_SUFFIX.length)}
              <span className="card-word-suffix">{FINISH_SUFFIX}</span>
            </>
          ) : (
            word
          )}
        </span>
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
