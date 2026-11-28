import { beforeEach, describe, expect, it } from "vitest";
import { setHourCycle } from "@/lib/laundry/clock";
import { extensionLabel, statusTone, statusWord, tokenWarning } from "@/lib/laundry/format";

// These tests write times in 24-hour form; the 12-hour default has its own tests.
beforeEach(() => setHourCycle("24"));

const CHECKED = "2026-11-28T05:00:00Z"; // 14:00 in Korea

describe("statusWord", () => {
  it("gives each state a short word", () => {
    expect(statusWord({ id: 1, status: "ready" })).toBe("사용 가능");
    expect(statusWord({ id: 1, status: "running", remaining: 35, checkedAt: CHECKED })).toBe("14:35 완료 예상");
    // Nearly done still shows the time, not a vague "soon".
    expect(statusWord({ id: 1, status: "running", remaining: 5, checkedAt: CHECKED })).toBe("14:05 완료 예상");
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
