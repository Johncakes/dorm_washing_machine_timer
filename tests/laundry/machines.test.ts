import { describe, expect, it } from "vitest";
import { linkDevice, moveInRow, numberByPosition } from "@/lib/laundry/machines";

describe("linkDevice", () => {
  const slots = [{ deviceId: "a" }, { deviceId: "b" }, { deviceId: null }];

  it("swaps two machines when one is linked where the other was", () => {
    expect(linkDevice(slots, 0, "b")).toEqual([{ deviceId: "b" }, { deviceId: "a" }, { deviceId: null }]);
  });

  it("leaves the old place empty when the new place had no machine", () => {
    expect(linkDevice(slots, 2, "a")).toEqual([{ deviceId: null }, { deviceId: "b" }, { deviceId: "a" }]);
  });

  it("unlinks without touching other slots", () => {
    expect(linkDevice(slots, 1, null)).toEqual([{ deviceId: "a" }, { deviceId: null }, { deviceId: null }]);
  });
});

describe("numberByPosition", () => {
  it("numbers each area's row from 1, top to bottom", () => {
    const named = numberByPosition([
      { area: "다산" as const, kind: "washer" as const, name: "x" },
      { area: "율곡" as const, kind: "washer" as const, name: "x" },
      { area: "다산" as const, kind: "dryer" as const, name: "x" },
      { area: "다산" as const, kind: "washer" as const, name: "x" },
    ]);

    expect(named.map((slot) => slot.name)).toEqual(["1", "1", "1", "2"]);
  });
});

describe("moveInRow", () => {
  const slots = [
    { id: 1, area: "다산" as const, kind: "washer" as const },
    { id: 11, area: "율곡" as const, kind: "washer" as const },
    { id: 2, area: "다산" as const, kind: "washer" as const },
    { id: 6, area: "다산" as const, kind: "dryer" as const },
    { id: 3, area: "다산" as const, kind: "washer" as const },
  ];

  const ids = (list: readonly { id: number }[]) => list.map((slot) => slot.id);

  it("moves a card to the front of its row and leaves other rows in place", () => {
    expect(ids(moveInRow(slots, "다산", "washer", 3, 0))).toEqual([3, 11, 1, 6, 2]);
  });

  it("moves a card to the end of its row", () => {
    expect(ids(moveInRow(slots, "다산", "washer", 1, 9))).toEqual([2, 11, 3, 6, 1]);
  });

  it("changes nothing for a machine that is not in the row", () => {
    expect(ids(moveInRow(slots, "다산", "washer", 6, 0))).toEqual([1, 11, 2, 6, 3]);
  });
});
