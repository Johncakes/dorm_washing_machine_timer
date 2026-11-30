"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveBoard } from "@/hooks/useLiveBoard";
import { usePushAlerts } from "@/hooks/usePushAlerts";
import { useNow } from "@/hooks/useNow";
import { KIND_LABELS, tokenWarning } from "@/lib/laundry/format";
import { cardBell, machineKey } from "@/lib/laundry/push";
import { AREAS, MACHINES_PER_KIND, ROW_KINDS, rowSlots, slotMachine, widestRow } from "@/lib/laundry/machines";
import { Brand } from "./Brand";
import { MachineCard } from "./MachineCard";
import { InstallGuide } from "./InstallGuide";
import { MachineDetail } from "./MachineDetail";
import { useHourCycle } from "@/hooks/useHourCycle";
import { SettingsButton } from "./Settings";
import type { MachineKind } from "@/lib/laundry/types";

/** One screen: each area answers "what's free?" first, then shows every machine. */
export function LaundryDashboard() {
  const board = useLiveBoard();
  const alerts = usePushAlerts();
  // Re-render every time on the page when 12/24-hour is switched.
  const hourCycle = useHourCycle();
  const now = useNow(30_000);

  const warning = board.loading ? null : tokenWarning(board.tokenExpiresBy, now);
  const [selected, setSelected] = useState<{ kind: MachineKind; id: number } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const toggleAlert = (kind: MachineKind, id: number) => {
    if (alerts.support === "needs-install") setGuideOpen(true);
    else void alerts.toggle({ kind, id });
  };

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
          <SettingsButton />
        </div>
      </header>

      {warning && (
        <p className="notice" role="status">
          <Link href="/admin">{warning} · 관리자 페이지에서 새 토큰을 연결해 주세요</Link>
        </p>
      )}

      {alerts.error && !selected && (
        <p className="notice" role="alert">
          {alerts.error}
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
                        alertBusy={alerts.busy}
                        onAlert={() => toggleAlert(kind, slot.id)}
                        onOpen={() => setSelected({ kind, id: slot.id })}
                      />
                    );
                  })}
                </ol>
              </div>
            ))}
          </section>
        ))}
      </div>

      <InstallGuide open={guideOpen} onClose={() => setGuideOpen(false)} />

      <MachineDetail
        machine={detail}
        kind={selected?.kind ?? "washer"}
        alerts={detail?.maintenance ? null : alerts}
        onClose={() => setSelected(null)}
      />
    </main>
  );
}
