import { describe, expect, it } from "vitest";
import { cardLines, extensionLabel, statusTone, statusWord, tokenWarning } from "@/lib/laundry/format";

const CHECKED = "2026-11-28T05:00:00Z"; // 14:00 in Korea

describe("statusWord", () => {
  it("gives each state a short word", () => {
    expect(statusWord({ id: 1, status: "ready" })).toBe("사용 가능");
    expect(statusWord({ id: 1, status: "running", remaining: 35, checkedAt: CHECKED })).toBe("14:35 종료");
    expect(statusWord({ id: 1, status: "running", remaining: 5, checkedAt: CHECKED })).toBe("곧 끝나요");
    expect(statusWord({ id: 1, status: "running", remaining: null })).toBe("사용 중");
    expect(statusWord({ id: 1, status: "paused", remaining: 20 })).toBe("일시정지");
    expect(statusWord({ id: 1, status: "offline" })).toBe("확인 필요");
    expect(statusWord({ id: 1, status: "unknown" })).toBeNull();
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
  it("is green when free, blue in use, red when it needs checking, and absent when unconnected", () => {
    expect(statusTone({ id: 1, status: "ready" })).toBe("free");
    expect(statusTone({ id: 1, status: "running" })).toBe("busy");
    expect(statusTone({ id: 1, status: "paused" })).toBe("busy");
    expect(statusTone({ id: 1, status: "offline" })).toBe("problem");
    expect(statusTone({ id: 1, status: "unavailable" })).toBe("problem");
    expect(statusTone({ id: 1, status: "error" })).toBe("problem");
    expect(statusTone({ id: 1, status: "unknown" })).toBeNull();
  });
});

describe("cardLines", () => {
  // 14:00 in Korea.
  const now = Date.parse(CHECKED);
  const kst = (hhmm: string) => new Date(`2026-11-28T${hhmm}:00+09:00`).toISOString();

  const cycle = (extra: Partial<NonNullable<Parameters<typeof cardLines>[0]["lastCycle"]>> = {}) => ({
    startedAt: kst("12:24"),
    startedBeforeLog: false,
    latest: { at: kst("12:28"), kind: "phase" as const, phase: "drying", minutes: null },
    endedAt: null,
    outcome: "running" as const,
    ...extra,
  });

  it("shows the start, the latest change and the expected end while running", () => {
    const lines = cardLines({ id: 1, status: "running", remaining: 50, checkedAt: CHECKED, lastCycle: cycle() }, now);

    expect(lines).toEqual(["12:24 시작", "12:28 건조", "14:50 종료"]);
  });

  it("says 곧 끝나요 near the end, and names pauses and extensions", () => {
    expect(cardLines({ id: 1, status: "running", remaining: 3, checkedAt: CHECKED, lastCycle: cycle() }, now).at(-1)).toBe("곧 끝나요");

    const paused = cycle({ latest: { at: kst("13:10"), kind: "pause", phase: null, minutes: null }, outcome: "paused" });
    // The pause line already says so; no second "일시정지".
    expect(cardLines({ id: 1, status: "paused", lastCycle: paused }, now)).toEqual(["12:24 시작", "13:10 일시정지"]);

    const extended = cycle({ latest: { at: kst("12:40"), kind: "extend", phase: null, minutes: 8 } });
    expect(cardLines({ id: 1, status: "running", remaining: 30, checkedAt: CHECKED, lastCycle: extended }, now)[1]).toBe("12:40 +8분");
  });

  it("shows when a free machine was last used, for a few hours", () => {
    const done = cycle({ endedAt: kst("13:45"), outcome: "completed" });

    expect(cardLines({ id: 1, status: "ready", lastCycle: done }, now)).toEqual(["12:24 시작", "13:45 완료"]);
    expect(cardLines({ id: 1, status: "ready", lastCycle: { ...done, outcome: "stopped" } }, now)[1]).toBe("13:45 중간 정지");
    expect(cardLines({ id: 1, status: "ready", lastCycle: done }, now + 7 * 3600_000)).toEqual([]);
    expect(cardLines({ id: 1, status: "ready", lastCycle: null }, now)).toEqual([]);
  });

  it("falls back to the plain status without a logged cycle", () => {
    expect(cardLines({ id: 1, status: "running", remaining: 30, checkedAt: CHECKED }, now)).toEqual(["14:30 종료"]);
    expect(cardLines({ id: 1, status: "running" }, now)).toEqual(["사용 중"]);
    expect(cardLines({ id: 1, status: "offline" }, now)).toEqual([]);
  });
});
