import { describe, expect, it } from "vitest";
import { areaSummary, relativeTime, statusWord } from "@/lib/laundry/format";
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

describe("relativeTime", () => {
  const now = Date.parse(CHECKED);

  it("says how long ago, in plain words", () => {
    expect(relativeTime(CHECKED, now + 2_000)).toBe("방금");
    expect(relativeTime(CHECKED, now + 12_000)).toBe("12초 전");
    expect(relativeTime(CHECKED, now + 185_000)).toBe("3분 전");
    expect(relativeTime(null, now)).toBeNull();
  });
});
