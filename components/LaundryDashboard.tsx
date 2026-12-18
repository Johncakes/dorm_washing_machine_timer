"use client";

import { useEffect, useRef, useState } from "react";
import { useAdmin, useAdminDevices, useLayoutSave } from "@/hooks/useAdmin";
import { useCardDrag } from "@/hooks/useCardDrag";
import { useLiveBoard } from "@/hooks/useLiveBoard";
import { usePushAlerts } from "@/hooks/usePushAlerts";
import { useNow } from "@/hooks/useNow";
import { useOpenEvents } from "@/hooks/useOpenEvents";
import { track } from "@/lib/laundry/analytics";
import { KIND_LABELS, tokenWarning } from "@/lib/laundry/format";
import { cardBell, machineKey } from "@/lib/laundry/push";
import {
  AREAS,
  type AreaName,
  MACHINES_PER_KIND,
  ROW_KINDS,
  moveInRow,
  numberByPosition,
  rowSlots,
  slotMachine,
  widestRow,
} from "@/lib/laundry/machines";
import { Brand } from "./Brand";
import { MachineCard } from "./MachineCard";
import { MachineDetail } from "./MachineDetail";
import { useHourCycle } from "@/hooks/useHourCycle";
import { ArrangeIcon, CheckIcon, CloseIcon, FeedbackIcon, PlusIcon } from "./icons";
import { SettingsButton } from "./Settings";
import { AccountsDialog, LoginDialog } from "./admin/AdminDialogs";
import { AddMachineDialog } from "./admin/AddMachineDialog";
import { MachineAdmin } from "./admin/MachineAdmin";
import type { AdminSlot, LayoutSlot, ListedMachine, MachineKind } from "@/lib/laundry/types";

/** The Google Form residents send feedback with. */
const FEEDBACK_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSc1IkA9y21j9BMraIJJg3wlVq27Vd47HcJ2MF3ATIXXAZoBNA/viewform?usp=publish-editor";

/** An area whose rows the admin is putting in order, and the order so far (saved with the tick). */
interface Arranging {
  area: AreaName;
  slots: AdminSlot[];
}

/**
 * Samsung sign-in started from the dashboard comes back to `/?smartthings=…`: the
 * accounts pop-up opens again to say how it went (its panel reads and clears the address).
 */
function useSignInReturn(): [boolean, () => void] {
  // Read once in the browser. The server renders without it, which matches: the pop-up also waits for the admin check.
  const [returned, setReturned] = useState(
    () => typeof window !== "undefined" && new URL(window.location.href).searchParams.has("smartthings"),
  );

  return [returned, () => setReturned(false)];
}

/** One screen: each area answers "what's free?" first, then shows every machine. */
export function LaundryDashboard() {
  const board = useLiveBoard();
  const alerts = usePushAlerts();
  // Re-render every time on the page when 12/24-hour is switched.
  const hourCycle = useHourCycle();
  const now = useNow(30_000);
  const { admin } = useAdmin();
  const devices = useAdminDevices(admin);
  const save = useLayoutSave();

  useOpenEvents();

  const [dialog, setDialog] = useState<"login" | "accounts" | null>(null);
  const [signInReturned, clearSignInReturn] = useSignInReturn();
  const [adding, setAdding] = useState<AreaName | null>(null);
  const [arranging, setArranging] = useState<Arranging | null>(null);
  // A card moved with the keyboard keeps focus where it lands.
  const refocus = useRef<{ kind: MachineKind; id: number } | null>(null);

  const warning = board.loading ? null : tokenWarning(board.tokenExpiresBy, now);
  const [selected, setSelected] = useState<{ kind: MachineKind; id: number } | null>(null);
  const arrangingArea = admin ? (arranging?.area ?? null) : null;
  // While an area is put in order, the board shows that order, numbered as it will be saved.
  const layout: readonly LayoutSlot[] = arranging && arrangingArea ? numberByPosition(arranging.slots) : board.layout;
  // The open pop-up follows the live reading, so its minutes keep counting down.
  const selectedSlot = selected ? board.layout.find((slot) => slot.kind === selected.kind && slot.id === selected.id) : undefined;
  const detail = selectedSlot ? slotMachine(selectedSlot, board.machines) : null;
  // Cards are sized so the longest row fits; rows with fewer machines leave space on the right.
  const columns = Math.max(MACHINES_PER_KIND, widestRow(layout));

  useEffect(() => {
    const moved = refocus.current;

    if (!moved) return;

    refocus.current = null;
    document.querySelector<HTMLElement>(`.cards[data-kind="${moved.kind}"] [data-slot="${moved.id}"] .card-hit`)?.focus();
  });

  // SAFETY: --cols is a custom property, which CSSProperties doesn't list; its value is a plain number.
  const boardStyle = { "--cols": columns } as React.CSSProperties;

  const openAdmin = () => setDialog(admin ? "accounts" : "login");

  const move = (kind: MachineKind, id: number, index: number) =>
    setArranging((current) => current && { ...current, slots: moveInRow(current.slots, current.area, kind, id, index) });

  const startArranging = (area: AreaName) => {
    if (!devices.data) return;

    save.reset();
    setArranging({ area, slots: devices.data.slots });
  };

  const finishArranging = () => {
    if (!arranging) return;

    save.mutate(arranging.slots, { onSuccess: () => setArranging(null) });
  };

  return (
    <main className="board" data-clock={hourCycle} style={boardStyle}>
      <header className="bar">
        <Brand />
        <div className="bar-actions">
          <button
            type="button"
            className="status"
            data-state={board.live ? "live" : "offline"}
            data-admin={admin || undefined}
            aria-haspopup="dialog"
            aria-label={`${board.live ? "Live" : "Offline"}, ${admin ? "SmartThings 계정" : "관리자 로그인"}`}
            onClick={openAdmin}
          >
            <span className="status-dot" aria-hidden="true" />
            {board.live ? "Live" : "Offline"}
          </button>
          <a
            className="feedback-link"
            href={FEEDBACK_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="피드백 보내기 (새 창)"
            onClick={() => track("feedback-open", {})}
          >
            <FeedbackIcon />
            피드백
          </a>
          <SettingsButton />
        </div>
      </header>

      {warning && (
        <p className="notice" role="status">
          <button type="button" className="notice-button" onClick={openAdmin}>
            {warning} · 관리자 로그인 후 새 토큰을 연결해 주세요
          </button>
        </p>
      )}

      <div className="areas">
        {AREAS.map((area) => {
          const arrangingHere = arrangingArea === area.name;

          return (
            <section key={area.name} className="area" aria-labelledby={`area-${area.name}`}>
              <div className="area-head">
                <h2 className="area-title" id={`area-${area.name}`}>
                  {area.name}
                  <small>({area.group})</small>
                </h2>
                {admin && !arrangingArea && (
                  <div className="area-tools">
                    <button
                      type="button"
                      className="icon-button small"
                      disabled={!devices.data}
                      aria-label={`${area.name} 기기 추가`}
                      title="기기 추가"
                      aria-haspopup="dialog"
                      onClick={() => setAdding(area.name)}
                    >
                      <PlusIcon />
                    </button>
                    <button
                      type="button"
                      className="icon-button small"
                      disabled={!devices.data}
                      aria-label={`${area.name} 순서 바꾸기`}
                      title="순서 바꾸기"
                      onClick={() => startArranging(area.name)}
                    >
                      <ArrangeIcon />
                    </button>
                  </div>
                )}
                {arrangingHere && (
                  <div className="area-tools">
                    <span className="area-hint">끌어서 순서 바꾸기</span>
                    <button
                      type="button"
                      className="icon-button small"
                      disabled={save.isPending}
                      aria-label="취소"
                      title="취소"
                      onClick={() => setArranging(null)}
                    >
                      <CloseIcon />
                    </button>
                    <button
                      type="button"
                      className="icon-button small filled"
                      disabled={save.isPending}
                      aria-label="순서 저장"
                      title="저장"
                      onClick={finishArranging}
                    >
                      <CheckIcon />
                    </button>
                    {save.error && (
                      <span className="area-error" role="alert">
                        {save.error.message}
                      </span>
                    )}
                  </div>
                )}
              </div>
              {ROW_KINDS.map((kind) => (
                <div key={kind} className="row">
                  <span className="row-label">{KIND_LABELS[kind]}</span>
                  <CardRow kind={kind} arranging={arrangingHere} onMove={(id, index) => move(kind, id, index)}>
                    {(dragging) =>
                      rowSlots(layout, area.name, kind).map((slot, index, row) => {
                        const machine = slotMachine(slot, board.machines);

                        return (
                          <MachineCard
                            key={slot.id}
                            machine={machine}
                            kind={kind}
                            alert={
                              slot.maintenance
                                ? null
                                : cardBell(alerts.support, alerts.waiting.has(machineKey({ kind, id: slot.id })), machine.status)
                            }
                            onOpen={() => {
                              setSelected({ kind, id: slot.id });
                              track("machine-open", { kind, area: area.name, status: machine.status });
                            }}
                            arrange={
                              arrangingHere
                                ? {
                                    caption: deviceCaption(arranging?.slots ?? [], slot, devices.data?.smartThings ?? []),
                                    dragging: dragging === slot.id,
                                    onMove: (step) => {
                                      if (index + step < 0 || index + step >= row.length) return;

                                      refocus.current = { kind, id: slot.id };
                                      move(kind, slot.id, index + step);
                                    },
                                  }
                                : undefined
                            }
                          />
                        );
                      })
                    }
                  </CardRow>
                </div>
              ))}
            </section>
          );
        })}
      </div>

      <MachineDetail
        machine={detail}
        kind={selected?.kind ?? "washer"}
        alerts={detail?.maintenance ? null : alerts}
        adminTools={admin && selected ? <MachineAdmin kind={selected.kind} id={selected.id} onDeleted={() => setSelected(null)} /> : null}
        onClose={() => setSelected(null)}
      />

      <LoginDialog open={dialog === "login" && !admin} onClose={() => setDialog(null)} />
      <AccountsDialog
        open={admin && (dialog === "accounts" || signInReturned)}
        onClose={() => {
          setDialog(null);
          clearSignInReturn();
        }}
      />
      <AddMachineDialog area={admin ? adding : null} devices={devices.data} onClose={() => setAdding(null)} />
    </main>
  );
}

/** What an arranged card shows: the SmartThings name of the machine its slot reads. */
function deviceCaption(slots: readonly AdminSlot[], slot: LayoutSlot, smartThings: readonly ListedMachine[]): string {
  const deviceId = slots.find((s) => s.kind === slot.kind && s.id === slot.id)?.deviceId ?? null;

  if (deviceId === null) return "연결 안 됨";

  return smartThings.find((machine) => machine.deviceId === deviceId)?.label ?? "이름 없음";
}

interface CardRowProps {
  kind: MachineKind;
  /** Its area is being put in order: the cards can be dragged along the row. */
  arranging: boolean;
  onMove: (id: number, index: number) => void;
  children: (dragging: number | null) => React.ReactNode;
}

/** One row's cards. */
function CardRow({ kind, arranging, onMove, children }: CardRowProps) {
  const drag = useCardDrag(arranging, onMove);

  return (
    <ol className="cards" data-kind={kind} {...drag.handlers}>
      {children(drag.dragging)}
    </ol>
  );
}
