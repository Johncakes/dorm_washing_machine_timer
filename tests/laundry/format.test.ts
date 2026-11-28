import { describe, expect, it } from "vitest";
import { areaSummary, extensionLabel, statusWord, tokenWarning } from "@/lib/laundry/format";
import { unconnectedMachines } from "@/lib/laundry/machines";
import type { Machine } from "@/lib/laundry/types";

const CHECKED = "2026-11-28T05:00:00Z"; // 14:00 in Korea

describe("statusWord", () => {
  it("gives each state a short word", () => {
    expect(statusWord({ id: 1, status: "ready" })).toBe("비어 있음");
    expect(statusWord({ id: 1, status: "running", remaining: 35, checkedAt: CHECKED })).toBe("14:35 종료");
    expect(statusWord({ id: 1, status: "running", remaining: 5, checkedAt: CHECKED })).toBe("곧 끝나요");
    expect(statusWord({ id: 1, status: "running", remaining: null })).toBe("사용 중");
    expect(statusWord({ id: 1, status: "paused", remaining: 20 })).toBe("일시정지");
    expect(statusWord({ id: 1, status: "offline" })).toBe("확인 필요");
    expect(statusWord({ id: 1, status: "unknown" })).toBeNull();
  });
});

describe("areaSummary", () => {
  const area = (washers: Machine["status"][], dryers: Machine["status"][]) => ({
    washer: washers.map((status, i): Machine => ({ id: i + 1, status })),
    dryer: dryers.map((status, i): Machine => ({ id: i + 1, status })),
  });

  it("counts free machines, or says none are free or none are connected", () => {
    expect(areaSummary(area(["ready", "running", "ready"], ["ready", "offline"]))).toBe("세탁기 2 · 건조기 1 비어 있어요");
    expect(areaSummary(area(["running"], ["paused"]))).toBe("모두 사용 중이에요");
    expect(areaSummary(unconnectedMachines())).toBe("연결 안 됨");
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
