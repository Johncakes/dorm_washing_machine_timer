"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAdminDevices } from "@/hooks/useAdmin";
import { MachineAdmin } from "./admin/MachineAdmin";
import { InstallGuide } from "./InstallGuide";
import type { PushAlerts } from "@/hooks/usePushAlerts";
import { track } from "@/lib/laundry/analytics";
import { alertOffer, machineKey } from "@/lib/laundry/push";
import { historyQuery } from "@/lib/laundry/queries";
import {
  KIND_LABELS,
  MAINTENANCE_LABEL,
  STATUS_LABELS,
  clockTime,
  doorLabel,
  doorNote,
  finishTime,
  isTimed,
  statusTone,
} from "@/lib/laundry/format";
import { OUTCOME_LABELS, changeText, dateTime, duration, minutesBetween, splitUses, timeOnly, usesByDay } from "@/lib/laundry/log-format";
import type { Cycle, Machine, MachineKind } from "@/lib/laundry/types";
import { BellIcon, CloseIcon, PencilIcon } from "./icons";
import { Modal } from "./Modal";

interface MachineDetailProps {
  /** The machine to show, kept up to date by the dashboard's polling, or null when closed. */
  machine: Machine | null;
  kind: MachineKind;
  /** This browser's "finished" notifications; null where they can't be set (machines under maintenance). */
  alerts: PushAlerts | null;
  /** Signed in as admin: the title is the SmartThings name, and 편집 at the bottom opens the machine's settings. */
  admin: boolean;
  onClose: () => void;
}

/**
 * A machine's details: how many minutes are left and when it ends, when the
 * current use started and what it has done so far, and the use before it.
 */
export function MachineDetail({ machine, kind, alerts, admin, onClose }: MachineDetailProps) {
  const open = machine !== null;
  const id = machine?.id ?? 0;
  const status = machine?.status ?? "unknown";

  // Fetch the machine's uses when it opens, and again when its state changes (say, it finishes).
  // Meanwhile the same machine keeps showing the uses it had; another machine shows "loading".
  const history = useQuery({
    ...historyQuery(kind, id, status),
    enabled: open,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === kind && previousQuery.queryKey[3] === id ? previous : undefined,
  });

  const uses = history.isSuccess ? splitUses(status, history.data.cycles) : { current: null, previous: [] };
  const tone = machine ? statusTone(machine) : null;

  // The admin's 편집 view, for this machine only: opening another machine starts on its details.
  const [editing, setEditing] = useState<string | null>(null);
  const machineKey = `${kind}:${id}`;
  const isEditing = admin && editing === machineKey;
  const devices = useAdminDevices(admin);
  const slot = admin ? devices.data?.slots.find((s) => s.kind === kind && s.id === id) : undefined;
  const smartThingsName = slot ? (devices.data?.smartThings.find((m) => m.deviceId === slot.deviceId)?.label ?? null) : null;
  const plainName = `${KIND_LABELS[kind]} ${machine?.name ?? id}`;

  const close = () => {
    setEditing(null);
    onClose();
  };

  return (
    <Modal open={open} onClose={close} id="machine-detail" labelledBy="machine-detail-title">
      {machine && (
        <div className="detail">
          <div className="dialog-head">
            <div className="detail-title">
              <h2 id="machine-detail-title">
                {smartThingsName ?? plainName}
                {smartThingsName && slot && (
                  <small>
                    {" "}
                    {slot.area} {plainName}
                  </small>
                )}
              </h2>
              <span className="detail-status" data-tone={machine.maintenance ? undefined : (tone ?? undefined)}>
                {tone && !machine.maintenance && <span className="card-bubble" data-tone={tone} aria-hidden="true" />}
                {machine.maintenance ? MAINTENANCE_LABEL : STATUS_LABELS[machine.status]}
              </span>
            </div>
            <button type="button" className="icon-button" aria-label="닫기" onClick={close}>
              <CloseIcon />
            </button>
          </div>

          {isEditing ? (
            <MachineAdmin kind={kind} id={id} onDeleted={close} onDone={() => setEditing(null)} />
          ) : (
            <>
              <ConnectionNote machine={machine} />

              <DoorSection machine={machine} kind={kind} />

              <NowSection machine={machine} kind={kind} current={uses.current} alerts={alerts} />

              {history.isPending && <p className="detail-note">기록을 불러오는 중…</p>}
              {history.isError && <p className="detail-note">기록을 불러오지 못했어요.</p>}

              {history.isSuccess && (
                <section className="detail-section" aria-labelledby="detail-previous">
                  <h3 id="detail-previous">이전 사용</h3>
                  {uses.previous.length > 0 ? (
                    usesByDay(uses.previous.slice(0, PREVIOUS_LIMIT)).map(({ day, cycles }) => (
                      <section key={day} className="detail-day">
                        <h4 className="detail-day-title">{day}</h4>
                        <ul className="detail-uses">
                          {cycles.map((cycle) => (
                            <li key={cycle.startedAt}>
                              <PreviousUse cycle={cycle} />
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))
                  ) : (
                    <p className="detail-note">최근 30일 동안 기록이 없어요.</p>
                  )}
                </section>
              )}

              {admin && (
                <button type="button" className="detail-edit with-icon" onClick={() => setEditing(machineKey)}>
                  <PencilIcon />
                  편집
                </button>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

interface ConnectionNoteProps {
  machine: Machine;
}

/** Why a disconnected machine has no live reading, and that its earlier uses are still below. */
function ConnectionNote({ machine }: ConnectionNoteProps) {
  if (machine.maintenance) return <p className="detail-note detail-warning">이 기기는 점검 중이에요. 이전 기록은 아래에서 볼 수 있어요.</p>;

  if (machine.status === "disconnected")
    return (
      <p className="detail-note detail-warning">
        SmartThings에서 이 기기를 더 이상 읽을 수 없어요
        {machine.updatedAt && ` (마지막 확인 ${dateTime(machine.updatedAt)})`}. 다른 계정에 등록됐을 수 있어요. 이전 기록은 아래에서 볼 수
        있어요.
      </p>
    );

  return null;
}

interface DoorSectionProps {
  machine: Machine;
  kind: MachineKind;
}

/** The door sensor's reading and, for a stopped machine, whether laundry is probably still inside. */
function DoorSection({ machine, kind }: DoorSectionProps) {
  const door = doorLabel(machine);

  if (!door) return null;

  const note = doorNote(machine, kind);

  return (
    <>
      <dl className="facts">
        <div>
          <dt>문</dt>
          <dd>{door}</dd>
        </div>
      </dl>
      {note && <p className="detail-note">{note}</p>}
    </>
  );
}

interface NowSectionProps {
  machine: Machine;
  kind: MachineKind;
  current: Cycle | null;
  /** This browser's alerts; null where they can't be set (machines under maintenance). */
  alerts: PushAlerts | null;
}

/**
 * Minutes left (with the 알림 toggle at the section's top right), expected end, start, current step,
 * and the current use's timeline.
 */
function NowSection({ machine, kind, current, alerts }: NowSectionProps) {
  if (machine.status !== "running" && machine.status !== "paused") return null;

  const finish = finishTime(machine);
  const offer = alerts ? alertOffer(alerts.support, machine.status) : null;

  return (
    <section className="detail-section" aria-labelledby="detail-now">
      <div className="detail-now-head">
        <h3 id="detail-now">남은 시간</h3>
        {alerts && (offer === "toggle" || offer === "install") && (
          <AlertToggle machine={machine} kind={kind} alerts={alerts} install={offer === "install"} />
        )}
      </div>

      <div className="detail-remaining">
        {isTimed(machine) ? (
          <>
            <strong>{machine.remaining}</strong>분
          </>
        ) : (
          <strong className="detail-paused">{STATUS_LABELS[machine.status]}</strong>
        )}
      </div>

      {offer === "unsupported" && <p className="detail-now-note">이 브라우저는 알림을 지원하지 않아요.</p>}
      {alerts?.error && (
        <p className="detail-now-note detail-warning" role="alert">
          {alerts.error}
        </p>
      )}

      <dl className="facts">
        <div>
          <dt>시작</dt>
          <dd>{current ? clockTime(new Date(current.startedAt)) : "—"}</dd>
        </div>
        <div>
          <dt>완료 예상</dt>
          <dd>{finish ?? "—"}</dd>
        </div>
        <div>
          <dt>지금 단계</dt>
          <dd>{machine.course || "—"}</dd>
        </div>
        {(machine.extendedTotalMinutes ?? 0) > 0 && (
          <div>
            <dt>늘어난 시간</dt>
            <dd>+{machine.extendedTotalMinutes}분</dd>
          </div>
        )}
      </dl>

      {current && <Timeline cycle={current} />}
    </section>
  );
}

interface AlertToggleProps {
  machine: Machine;
  kind: MachineKind;
  alerts: PushAlerts;
  /** iPhone Safari: the toggle explains how to add the site to the home screen first. */
  install: boolean;
}

/**
 * The 알림 pill at the top right of 남은 시간: a push notification when this machine
 * finishes (and when its time goes up). Crossed-out bell and "알림" while off, filled
 * bell and "알림 켜짐" while on. In iPhone Safari it opens the install guide instead.
 */
function AlertToggle({ machine, kind, alerts, install }: AlertToggleProps) {
  const [guideOpen, setGuideOpen] = useState(false);
  const waiting = !install && alerts.waiting.has(machineKey({ kind, id: machine.id }));
  const name = `${KIND_LABELS[kind]} ${machine.name ?? machine.id}`;

  return (
    <>
      <button
        type="button"
        className="alert-toggle"
        data-on={waiting || undefined}
        aria-pressed={install ? undefined : waiting}
        aria-haspopup={install ? "dialog" : undefined}
        aria-label={`${name} ${waiting ? "알림 끄기" : "끝나면 알림 받기"}`}
        disabled={!install && alerts.busy}
        onClick={() => {
          if (!install) return void alerts.toggle({ kind, id: machine.id });

          setGuideOpen(true);
          track("install-guide", {});
        }}
      >
        <span className="alert-toggle-pill">
          <BellIcon filled={waiting} />
          {waiting ? "알림 켜짐" : "알림"}
        </span>
      </button>
      {install && <InstallGuide open={guideOpen} onClose={() => setGuideOpen(false)} />}
    </>
  );
}

/** How many previous uses the pop-up lists. */
const PREVIOUS_LIMIT = 5;

interface PreviousUseProps {
  cycle: Cycle;
}

/**
 * One finished use, closed: a line with when it ran, how long and how it ended.
 * The date is the heading above it, so the line shows only the times. Opening
 * it shows that use's details and timeline.
 */
function PreviousUse({ cycle }: PreviousUseProps) {
  const end = cycle.endedAt ?? cycle.finishedAt;
  const minutes = minutesBetween(cycle.startedAt, end);

  return (
    <details className="detail-use">
      <summary>
        <span className="detail-use-when">
          {timeOnly(cycle.startedAt)}
          {end && ` – ${timeOnly(end)}`}
        </span>
        <span className="detail-use-length">{minutes !== null ? duration(minutes) : ""}</span>
        <span className="detail-use-outcome" data-outcome={cycle.outcome}>
          {OUTCOME_LABELS[cycle.outcome]}
        </span>
      </summary>
      <dl className="facts">
        <div>
          <dt>시작</dt>
          <dd>{timeOnly(cycle.startedAt)}</dd>
        </div>
        <div>
          <dt>끝</dt>
          <dd>{end ? timeOnly(end) : "—"}</dd>
        </div>
        <div>
          <dt>걸린 시간</dt>
          <dd>{minutes !== null ? duration(minutes) : "—"}</dd>
        </div>
        <div>
          <dt>코스</dt>
          <dd>{cycle.course ?? "—"}</dd>
        </div>
        {cycle.extendedMinutes > 0 && (
          <div>
            <dt>늘어난 시간</dt>
            <dd>+{cycle.extendedMinutes}분</dd>
          </div>
        )}
      </dl>
      <Timeline cycle={cycle} />
    </details>
  );
}

interface TimelineProps {
  cycle: Cycle;
}

/** The use's changes, oldest first. */
function Timeline({ cycle }: TimelineProps) {
  return (
    <ol className="detail-timeline">
      {cycle.events.map((event, i) => {
        const text = changeText(event, cycle);

        return (
          <li key={`${event.at}-${i}`} data-tone={text.tone}>
            <time dateTime={event.at}>{timeOnly(event.at)}</time>
            <span className="detail-label">{text.label}</span>
            {text.detail && <span className="detail-detail">{text.detail}</span>}
          </li>
        );
      })}
    </ol>
  );
}
