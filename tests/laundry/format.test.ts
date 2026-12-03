import { beforeEach, describe, expect, it } from "vitest";
import { setHourCycle } from "@/lib/laundry/clock";
import {
  doorLabel,
  doorNote,
  extensionLabel,
  laundryLikelyInside,
  machineLabel,
  statusTone,
  statusWord,
  tokenWarning,
} from "@/lib/laundry/format";
import type { Machine } from "@/lib/laundry/types";

// These tests write times in 24-hour form; the 12-hour default has its own tests.
beforeEach(() => setHourCycle("24"));

const CHECKED = "2026-11-28T05:00:00Z"; // 14:00 in Korea

describe("statusWord", () => {
  it("gives each state a short word", () => {
    expect(statusWord({ id: 1, status: "ready" })).toBe("사용 가능");
    expect(statusWord({ id: 1, status: "running", remaining: 35, checkedAt: CHECKED })).toBe("14:35 완료");
    // Nearly done still shows the time, not a vague "soon".
    expect(statusWord({ id: 1, status: "running", remaining: 5, checkedAt: CHECKED })).toBe("14:05 완료");
    expect(statusWord({ id: 1, status: "running", remaining: null })).toBe("사용 중");
    expect(statusWord({ id: 1, status: "paused", remaining: 20 })).toBe("일시정지");
    expect(statusWord({ id: 1, status: "offline" })).toBe("확인 필요");
    expect(statusWord({ id: 1, status: "disconnected" })).toBe("연결 끊김");
    expect(statusWord({ id: 1, status: "unknown" })).toBe("연결 안 됨");
  });
});

describe("tokenWarning", () => {
  const now = Date.parse(CHECKED);
  const inMinutes = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

  it("warns only without a token, after expiry, or in the last hour", () => {
    expect(tokenWarning(null, now)).toBe("SmartThings 토큰이 연결되지 않았어요");
    expect(tokenWarning(inMinutes(-1), now)).toBe("SmartThings 토큰이 만료됐어요");
    expect(tokenWarning(inMinutes(45), now)).toBe("SmartThings 토큰이 늦어도 14:45에 만료돼요");
    expect(tokenWarning(inMinutes(61), now)).toBeNull();
  });
});

describe("extensionLabel", () => {
  it("shows added minutes only while a cycle is going", () => {
    expect(extensionLabel({ id: 1, status: "running", remaining: 30, extendedMinutes: 8 })).toBe("+8분 추가");
    expect(extensionLabel({ id: 1, status: "paused", extendedMinutes: 8 })).toBe("+8분 추가");
    expect(extensionLabel({ id: 1, status: "running", remaining: 30, extendedMinutes: 0 })).toBeNull();
    expect(extensionLabel({ id: 1, status: "ready", extendedMinutes: 8 })).toBeNull();
  });
});

describe("statusTone", () => {
  it("is green when free, blue in use, and red when it needs checking or isn't connected", () => {
    expect(statusTone({ id: 1, status: "ready" })).toBe("free");
    expect(statusTone({ id: 1, status: "running" })).toBe("busy");
    expect(statusTone({ id: 1, status: "paused" })).toBe("busy");
    expect(statusTone({ id: 1, status: "offline" })).toBe("problem");
    expect(statusTone({ id: 1, status: "unavailable" })).toBe("problem");
    expect(statusTone({ id: 1, status: "error" })).toBe("problem");
    expect(statusTone({ id: 1, status: "disconnected" })).toBe("problem");
    expect(statusTone({ id: 1, status: "unknown" })).toBe("problem");
  });
});

describe("door display", () => {
  const leftInside: Machine = { id: 5, status: "ready", door: "closed", unopenedSinceStop: true, live: true };
  const emptied: Machine = { id: 5, status: "ready", door: "open", unopenedSinceStop: false, live: true };
  const noSensor: Machine = { id: 5, status: "ready", live: true };

  it("labels the door only when the device reports it", () => {
    expect(doorLabel(leftInside)).toBe("닫힘");
    expect(doorLabel(emptied)).toBe("열림");
    expect(doorLabel(noSensor)).toBeNull();
  });

  it("says laundry is still inside only after a stop with the door unopened", () => {
    expect(laundryLikelyInside(leftInside)).toBe(true);
    expect(laundryLikelyInside(emptied)).toBe(false);
    expect(laundryLikelyInside(noSensor)).toBe(false);
    expect(laundryLikelyInside({ ...leftInside, status: "running" })).toBe(false);

    expect(statusWord(leftInside, "washer")).toBe("세탁물 있음");
    expect(statusWord(leftInside, "dryer")).toBe("건조물 있음");
    expect(statusWord(noSensor, "washer")).toBe("사용 가능");
    expect(machineLabel(leftInside, "washer")).toContain("세탁물 남아 있음");
    expect(machineLabel(leftInside, "washer")).toContain("문 닫힘");
    expect(machineLabel(noSensor, "washer")).not.toContain("남아 있음");
  });

  it("explains the door reading in the detail pop-up", () => {
    expect(doorNote(leftInside, "washer")).toContain("문이 한 번도 열리지 않았어요");
    expect(doorNote(emptied, "dryer")).toContain("건조물을 꺼내는 중");
    expect(doorNote(noSensor, "washer")).toBeNull();
    expect(doorNote({ ...emptied, status: "running" }, "washer")).toBeNull();
  });
});
