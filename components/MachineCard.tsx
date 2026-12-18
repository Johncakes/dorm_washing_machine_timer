"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  MAINTENANCE_LABEL,
  elapsedFraction,
  extensionLabel,
  isSoon,
  isTimed,
  machineLabel,
  statusTone,
  statusWord,
} from "@/lib/laundry/format";
import type { Machine, MachineKind } from "@/lib/laundry/types";
import { ArrangeIcon, BellIcon, UnlinkIcon, WrenchIcon } from "./icons";

interface MachineCardProps {
  machine: Machine;
  kind: MachineKind;
  /**
   * The bell beside the status bubble, an indicator only: "off" (outline) on a
   * running machine this browser could get alerts for, "on" (filled) while it gets
   * them, null for none. Alerts are turned on and off in the pop-up.
   */
  alert?: "on" | "off" | null;
  /** Opens the machine's detail pop-up. */
  onOpen: () => void;
  /**
   * The admin is putting the row in order: the card is dragged instead of opened, and
   * shows `caption` (the SmartThings name) in place of its status word.
   */
  arrange?: { caption: string };
}

/**
 * One card: a slim header bar (a neutral tone just off the card's) with the machine
 * number on the left and a status bubble on the right (green free, blue in use, red
 * needs checking). Left of the bubble, running machines show a bell: an outline, filled
 * while this browser gets the machine's alerts (set in the pop-up). Under the bar sits a full
 * square body: the minutes left in blue while it
 * runs, and a short status word at the bottom left ("사용 가능", "2:35 PM 완료",
 * "연결 안 됨"; smaller with AM/PM times so they fit), and "+8분 추가" in the
 * top-right corner while the cycle gained time. Only running machines put
 * anything in the middle, so an empty middle reads as free. Only a machine
 * finishing soon is filled. A machine under maintenance is greyed out with only a
 * wrench in the middle and "점검 중". Clicking any card opens its details,
 * unconnected ones included, so earlier uses stay viewable.
 */
export function MachineCard({ machine, kind, alert = null, onOpen, arrange }: MachineCardProps) {
  if (arrange) return <ArrangeCard machine={machine} kind={kind} arrange={arrange} />;

  if (machine.maintenance) return <MaintenanceCard machine={machine} kind={kind} onOpen={onOpen} />;

  const label = machineLabel(machine, kind);
  const elapsed = elapsedFraction(machine);
  const word = statusWord(machine, kind);
  const extension = extensionLabel(machine) !== null ? machine.extendedMinutes : null;
  const tone = statusTone(machine);

  return (
    <li className="card" data-slot={machine.id} data-status={machine.status} data-soon={isSoon(machine) || undefined} title={label}>
      <span className="card-head">
        <span className="card-id">
          <span className="card-number">{machine.name ?? machine.id}</span>
        </span>
        {(alert || tone) && (
          <span className="card-status">
            {alert && (
              <span className="card-alert" data-on={alert === "on" || undefined} aria-hidden="true">
                <BellIcon filled={alert === "on"} />
              </span>
            )}
            {tone && <span className="card-bubble" data-tone={tone} aria-hidden="true" />}
          </span>
        )}
      </span>

      {/* The original square card; the header bar sits above it. */}
      <span className="card-body">
        {extension && (
          <span className="card-corner" aria-hidden="true">
            <span className="card-extra">
              +{extension}분<span className="card-extra-word"> 추가</span>
            </span>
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
      </span>

      {/* Covers the whole card, so anywhere on it opens the details. */}
      <button
        type="button"
        className="card-hit"
        aria-label={`${label}${alert === "on" ? ". 알림 켜짐" : ""}. 자세히 보기`}
        aria-haspopup="dialog"
        onClick={onOpen}
      />
    </li>
  );
}

/** A machine under maintenance: grey, a wrench in the middle, and "점검 중". */
function MaintenanceCard({ machine, kind, onOpen }: Omit<MachineCardProps, "alert">) {
  const label = machineLabel(machine, kind);

  return (
    <li className="card" data-slot={machine.id} data-maintenance title={label}>
      <span className="card-head">
        <span className="card-id">
          <span className="card-number">{machine.name ?? machine.id}</span>
        </span>
      </span>

      <span className="card-body">
        <span className="card-unlink card-wrench">
          <WrenchIcon />
        </span>
        <span className="card-word">{MAINTENANCE_LABEL}</span>
      </span>

      <button type="button" className="card-hit" aria-label={`${label}. 자세히 보기`} aria-haspopup="dialog" onClick={onOpen} />
    </li>
  );
}

/** A card while its row is put in order: its number, arrows, and the SmartThings machine it reads. */
function ArrangeFace({ machine, caption }: ArrangeFaceProps) {
  return (
    <>
      <span className="card-head">
        <span className="card-id">
          <span className="card-number">{machine.name ?? machine.id}</span>
        </span>
      </span>

      <span className="card-body">
        <span className="card-unlink card-grip">
          <ArrangeIcon />
        </span>
        <span className="card-word">{caption}</span>
      </span>
    </>
  );
}

interface ArrangeFaceProps {
  machine: Machine;
  caption: string;
}

/**
 * A card while its row is put in order (inside dnd-kit's sortable list): held by mouse,
 * finger or keyboard instead of opened. While it is held it stays faded where it will
 * land, and `ArrangeOverlay` follows the pointer.
 */
function ArrangeCard({ machine, kind, arrange }: Required<Pick<MachineCardProps, "machine" | "kind" | "arrange">>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: machine.id });
  const label = machineLabel(machine, kind);

  return (
    <li
      ref={setNodeRef}
      className="card"
      data-slot={machine.id}
      data-arrange
      data-placeholder={isDragging || undefined}
      title={arrange.caption}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <ArrangeFace machine={machine} caption={arrange.caption} />
      <button type="button" className="card-hit" {...attributes} {...listeners} aria-label={`${label}, ${arrange.caption}. 순서 바꾸기`} />
    </li>
  );
}

/** The lifted copy of a held card that follows the pointer. */
export function ArrangeOverlay({ machine, caption }: ArrangeFaceProps) {
  return (
    <div className="card" data-arrange data-overlay aria-hidden="true">
      <ArrangeFace machine={machine} caption={caption} />
    </div>
  );
}
