import { describe, expect, it } from "vitest";
import { linkDevice, numberByPosition } from "@/lib/laundry/machines";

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
