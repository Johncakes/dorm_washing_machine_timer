import { describe, expect, it } from "vitest";
import { SlidingWindow } from "@/lib/server/rate-limit";

describe("SlidingWindow", () => {
  it("fills up per key and frees up as events leave the window", () => {
    const window = new SlidingWindow(2, 1000);

    window.add("a", 0);
    window.add("a", 500);

    expect(window.isFull("a", 600)).toBe(true);
    expect(window.isFull("b", 600)).toBe(false);
    expect(window.isFull("a", 1001)).toBe(false);
  });

  it("forgets the least recently seen key past its size", () => {
    const window = new SlidingWindow(1, 60_000, 2);

    window.add("a", 0);
    window.add("b", 1);
    window.add("a", 2);
    window.add("c", 3);

    // "b" was seen least recently, so it went; "a" and "c" stay.
    expect(window.isFull("b", 4)).toBe(false);
    expect(window.isFull("a", 4)).toBe(true);
    expect(window.isFull("c", 4)).toBe(true);
  });
});
