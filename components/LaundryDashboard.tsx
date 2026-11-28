"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveBoard } from "@/hooks/useLiveBoard";
import { usePushAlerts } from "@/hooks/usePushAlerts";
import { useNow } from "@/hooks/useNow";
import { KIND_LABELS, tokenWarning } from "@/lib/laundry/format";
import { machineKey } from "@/lib/laundry/push";
import { type AreaName, AREAS, LIVE_AREA, ROW_KINDS, unconnectedMachines, withLiveMachines } from "@/lib/laundry/machines";
import { Brand } from "./Brand";
import { MachineCard } from "./MachineCard";
import { MachineDetail } from "./MachineDetail";
import { ClockToggle, useHourCycle } from "./ClockToggle";
import { ThemeToggle } from "./ThemeToggle";
import type { MachineKind } from "@/lib/laundry/types";

/** One screen: each area answers "what's free?" first, then shows every machine. */
export function LaundryDashboard() {
  const board = useLiveBoard();
  const alerts = usePushAlerts();
  // Re-render every time on the page when 12/24-hour is switched.
  const hourCycle = useHourCycle();
  const now = useNow(30_000);

  const liveMachines = withLiveMachines(board.machines);
  const empty = unconnectedMachines();
  const warning = board.loading ? null : tokenWarning(board.tokenExpiresBy, now);
  const [selected, setSelected] = useState<{ area: AreaName; kind: MachineKind; id: number } | null>(null);
  // The open pop-up follows the live reading, so its minutes keep counting down.
  const detailArea = selected ? (selected.area === LIVE_AREA ? liveMachines : empty) : null;
  const detail = selected && detailArea ? (detailArea[selected.kind][selected.id - 1] ?? null) : null;

  return (
    <main className="board" data-clock={hourCycle}>
      <header className="bar">
        <Brand />
        <div className="bar-actions">
          <ClockToggle />
          <ThemeToggle />
          <Link
            className="status"
            href="/admin"
            data-state={board.live ? "live" : "offline"}
            aria-label={`${board.live ? "Live" : "Offline"}, 관리자 페이지`}
          >
            <span className="status-dot" aria-hidden="true" />
            {board.live ? "Live" : "Offline"}
          </Link>
        </div>
      </header>

      {warning && (
        <p className="notice" role="status">
          <Link href="/admin">{warning} · 관리자 페이지에서 새 토큰을 연결해 주세요</Link>
        </p>
      )}

      <div className="areas">
        {AREAS.map((area) => {
          const machines = area.name === LIVE_AREA ? liveMachines : empty;

          return (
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
                    {machines[kind].map((machine) => (
                      <MachineCard
                        key={machine.id}
                        machine={machine}
                        kind={kind}
                        alert={area.name === LIVE_AREA && alerts.waiting.has(machineKey({ kind, id: machine.id }))}
                        onOpen={() => setSelected({ area: area.name, kind, id: machine.id })}
                      />
                    ))}
                  </ol>
                </div>
              ))}
            </section>
          );
        })}
      </div>

      <MachineDetail
        machine={detail}
        area={selected?.area ?? LIVE_AREA}
        kind={selected?.kind ?? "washer"}
        alerts={selected?.area === LIVE_AREA ? alerts : null}
        onClose={() => setSelected(null)}
      />
    </main>
  );
}
