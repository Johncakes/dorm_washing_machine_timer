"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveBoard } from "@/hooks/useLiveBoard";
import { usePushAlerts } from "@/hooks/usePushAlerts";
import { useNow } from "@/hooks/useNow";
import { useOpenEvents } from "@/hooks/useOpenEvents";
import { track } from "@/lib/laundry/analytics";
import { KIND_LABELS, tokenWarning } from "@/lib/laundry/format";
import { cardBell, machineKey } from "@/lib/laundry/push";
import { AREAS, MACHINES_PER_KIND, ROW_KINDS, rowSlots, slotMachine, widestRow } from "@/lib/laundry/machines";
import { Brand } from "./Brand";
import { MachineCard } from "./MachineCard";
import { MachineDetail } from "./MachineDetail";
import { useHourCycle } from "@/hooks/useHourCycle";
import { FeedbackIcon } from "./icons";
import { SettingsButton } from "./Settings";
import type { MachineKind } from "@/lib/laundry/types";

/** The Google Form residents send feedback with. */
const FEEDBACK_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSc1IkA9y21j9BMraIJJg3wlVq27Vd47HcJ2MF3ATIXXAZoBNA/viewform?usp=publish-editor";

/** One screen: each area answers "what's free?" first, then shows every machine. */
export function LaundryDashboard() {
  const board = useLiveBoard();
  const alerts = usePushAlerts();
  // Re-render every time on the page when 12/24-hour is switched.
  const hourCycle = useHourCycle();
  const now = useNow(30_000);

  useOpenEvents();

  const warning = board.loading ? null : tokenWarning(board.tokenExpiresBy, now);
  const [selected, setSelected] = useState<{ kind: MachineKind; id: number } | null>(null);
  // The open pop-up follows the live reading, so its minutes keep counting down.
  const selectedSlot = selected ? board.layout.find((slot) => slot.kind === selected.kind && slot.id === selected.id) : undefined;
  const detail = selectedSlot ? slotMachine(selectedSlot, board.machines) : null;
  // Cards are sized so the longest row fits; rows with fewer machines leave space on the right.
  const columns = Math.max(MACHINES_PER_KIND, widestRow(board.layout));

  // SAFETY: --cols is a custom property, which CSSProperties doesn't list; its value is a plain number.
  const boardStyle = { "--cols": columns } as React.CSSProperties;

  return (
    <main className="board" data-clock={hourCycle} style={boardStyle}>
      <header className="bar">
        <Brand />
        <div className="bar-actions">
          <Link
            className="status"
            href="/admin"
            data-state={board.live ? "live" : "offline"}
            aria-label={`${board.live ? "Live" : "Offline"}, 관리자 페이지`}
          >
            <span className="status-dot" aria-hidden="true" />
            {board.live ? "Live" : "Offline"}
          </Link>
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
          <Link href="/admin">{warning} · 관리자 페이지에서 새 토큰을 연결해 주세요</Link>
        </p>
      )}

      <div className="areas">
        {AREAS.map((area) => (
          <section key={area.name} className="area" aria-labelledby={`area-${area.name}`}>
            <div className="area-head">
              <h2 className="area-title" id={`area-${area.name}`}>
                {area.name}
                <small>({area.group})</small>
              </h2>
            </div>
            {ROW_KINDS.map((kind) => (
              <div key={kind} className="row">
                <span className="row-label">{KIND_LABELS[kind]}</span>
                <ol className="cards">
                  {rowSlots(board.layout, area.name, kind).map((slot) => {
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
                      />
                    );
                  })}
                </ol>
              </div>
            ))}
          </section>
        ))}
      </div>

      <MachineDetail
        machine={detail}
        kind={selected?.kind ?? "washer"}
        alerts={detail?.maintenance ? null : alerts}
        onClose={() => setSelected(null)}
      />
    </main>
  );
}
