import { describe, expect, it } from "vitest";
import { dateTime, duration, eventLabel, logEntries, minutesBetween, timeOnly } from "@/lib/laundry/log-format";
import type { Cycle, Outage } from "@/lib/laundry/types";

describe("log formatting", () => {
  it("shows Korea time", () => {
    expect(dateTime("2026-11-28T04:37:54Z")).toBe("11/28 13:37");
    expect(timeOnly("2026-11-28T15:05:00Z")).toBe("00:05");
    expect(dateTime("nonsense")).toBe("");
  });

  it("formats durations", () => {
    expect(minutesBetween("2026-11-28T04:00:00Z", "2026-11-28T05:06:20Z")).toBe(66);
    expect(minutesBetween("2026-11-28T04:00:00Z", null)).toBeNull();
    expect(duration(42)).toBe("42분");
    expect(duration(60)).toBe("1시간");
    expect(duration(66)).toBe("1시간 6분");
  });

  it("describes events", () => {
    const event = (kind: Parameters<typeof eventLabel>[0]["kind"], phase: string | null = null, minutes: number | null = null) =>
      eventLabel({ at: "", kind, phase, minutes });

    expect(event("extend", null, 8)).toBe("+8분 연장");
    expect(event("stop", null, 23)).toBe("중간에 멈춤 · 23분 남음");
    expect(event("phase", "rinse")).toBe("헹굼");
    expect(event("phase", "somethingNew")).toBe("somethingNew");
  });

  it("merges cycles and outages newest first", () => {
    const cycle: Cycle = {
      kind: "washer",
      id: 1,
      startedAt: "2026-11-28T05:00:00Z",
      startedBeforeLog: false,
      endedAt: null,
      finishedAt: null,
      outcome: "running",
      course: null,
      extendedMinutes: 0,
      progress: null,
      events: [],
    };

    const outage: Outage = { startedAt: "2026-11-28T06:00:00Z", endedAt: null, reason: "no_token" };

    expect(logEntries([cycle], [outage]).map((entry) => entry.type)).toEqual(["outage", "cycle"]);
  });
});
