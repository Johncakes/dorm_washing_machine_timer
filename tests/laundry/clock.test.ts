import { describe, expect, it } from "vitest";
import { DEFAULT_HOUR_CYCLE, formatClock, formatDateClock, hourCycle, setHourCycle } from "@/lib/laundry/clock";

// 18:22 and 00:05 in Korea.
const EVENING = new Date("2026-11-28T09:22:00Z");
const MIDNIGHT = new Date("2026-11-28T15:05:00Z");

describe("clock", () => {
  it("writes 12-hour times with AM/PM by default", () => {
    expect(DEFAULT_HOUR_CYCLE).toBe("12");
    expect(formatClock(EVENING, "12")).toBe("6:22 PM");
    expect(formatClock(MIDNIGHT, "12")).toBe("12:05 AM");
    expect(formatDateClock(EVENING, "12")).toBe("11/28 6:22 PM");
  });

  it("writes 24-hour times when chosen", () => {
    expect(formatClock(EVENING, "24")).toBe("18:22");
    expect(formatClock(MIDNIGHT, "24")).toBe("00:05");
    expect(formatDateClock(MIDNIGHT, "24")).toBe("11/29 00:05");
  });

  it("follows the current setting", () => {
    setHourCycle("12");
    expect(hourCycle()).toBe("12");
    expect(formatClock(EVENING)).toBe("6:22 PM");

    setHourCycle("24");
    expect(formatClock(EVENING)).toBe("18:22");
  });
});
