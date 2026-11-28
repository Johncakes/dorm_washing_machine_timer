"use client";

import { useState } from "react";
import { useLiveConnection } from "@/hooks/useLiveConnection";
import { useNow } from "@/hooks/useNow";
import { KIND_LABELS, areaSummary, relativeTime } from "@/lib/laundry/format";
import { AREAS, LIVE_AREA, ROW_KINDS, unconnectedMachines, withLiveMachines } from "@/lib/laundry/machines";
import { ConnectionDialog } from "./ConnectionDialog";
import { MachineCard } from "./MachineCard";

/** One screen: each area answers "what's free?" first, then shows every machine. */
export function LaundryDashboard() {
  const live = useLiveConnection();
  const now = useNow();
  const [connectionOpen, setConnectionOpen] = useState(false);

  const liveMachines = withLiveMachines(live.liveMachines);
  const empty = unconnectedMachines();
  const connected = live.active && live.phase === "connected";
  const problem = live.phase === "error" || live.phase === "expired";
  const updated = relativeTime(live.lastChecked, now);

  const openConnection = () => {
    live.setFeedback(null);
    setConnectionOpen(true);
  };

  return (
    <>
      <main className="board">
        <header className="bar">
          <h1 className="brand">경기푸른미래관 세탁 모니터링</h1>
          <button
            type="button"
            className="status"
            data-state={connected ? "connected" : problem ? "problem" : "off"}
            onClick={openConnection}
            aria-label={connected ? `${updated ?? ""} 업데이트됨. 연결 관리` : "SmartThings 연결"}
          >
            {(connected || problem) && <span className="status-dot" aria-hidden="true" />}
            {connected ? (updated ?? "연결됨") : problem ? "확인 필요" : "연결"}
          </button>
        </header>

        {live.notice && (
          <p className="notice" role="status">
            {live.notice}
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
                  <p className="area-summary">{areaSummary(machines)}</p>
                </div>
                {ROW_KINDS.map((kind) => (
                  <div key={kind} className="row">
                    <span className="row-label">{KIND_LABELS[kind]}</span>
                    <ol className="cards">
                      {machines[kind].map((machine) => (
                        <MachineCard key={machine.id} machine={machine} kind={kind} />
                      ))}
                    </ol>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      </main>

      <ConnectionDialog
        open={connectionOpen}
        onClose={() => setConnectionOpen(false)}
        connected={live.active}
        connecting={live.connecting}
        disconnecting={live.disconnecting}
        feedback={live.feedback}
        onConnect={live.connect}
        onDisconnect={live.disconnect}
        onFeedback={live.setFeedback}
      />
    </>
  );
}
