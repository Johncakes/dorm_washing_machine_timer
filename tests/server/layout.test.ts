import { describe, expect, it } from "vitest";
import { openDatabase } from "@/lib/server/db";
import { applyLayoutEdit, autoLink, polledDevices, readLayout, seedLayout, unlinkedLayout, writeLayout } from "@/lib/server/layout";
import type { AdminDevicesRequest, AdminSlot } from "@/lib/laundry/types";

const A = "11111111-2222-4333-8444-555555555555";
const B = "22222222-3333-4444-8555-666666666666";
const DRYER = "33333333-4444-4555-8666-777777777777";

const NONE = { washer: [], dryer: [] };

const asRequest = (slots: readonly AdminSlot[]): AdminDevicesRequest => ({ slots: [...slots] });

describe("seedLayout", () => {
  it("starts with five of each kind per area, the first area linked by the numbers the log knows", () => {
    const layout = seedLayout([
      { kind: "washer", number: 2, deviceId: A, lastSeen: "2026-11-01T00:00:00Z" },
      { kind: "washer", number: 2, deviceId: B, lastSeen: "2026-11-20T00:00:00Z" },
    ]);

    expect(layout).toHaveLength(20);
    expect(layout.filter((slot) => slot.area === "율곡").map((slot) => slot.id)).toEqual([6, 7, 8, 9, 10, 6, 7, 8, 9, 10]);
    // The newest device with that number wins.
    expect(layout.find((slot) => slot.kind === "washer" && slot.id === 2)?.deviceId).toBe(B);
    expect(layout.filter((slot) => slot.deviceId !== null)).toHaveLength(1);
  });
});

describe("readLayout / writeLayout", () => {
  it("round-trips the list in order and keeps an emptied list empty", () => {
    const db = openDatabase(":memory:");

    expect(readLayout(db)).toBeNull();

    const layout = unlinkedLayout().reverse();
    writeLayout(db, layout);
    expect(readLayout(db)).toEqual(layout);

    writeLayout(db, []);
    expect(readLayout(db)).toEqual([]);
  });

  it("drops notification requests for removed machines", () => {
    const db = openDatabase(":memory:");

    const add = db.prepare(
      "INSERT INTO push_subscriptions (endpoint, kind, number, p256dh, auth, created_at) VALUES ('https://push.test/x', 'washer', ?, 'k', 'a', 'now')",
    );

    add.run(1);
    add.run(2);

    writeLayout(
      db,
      unlinkedLayout().filter((slot) => !(slot.kind === "washer" && slot.id === 2)),
    );

    expect(db.prepare("SELECT number FROM push_subscriptions").all()).toEqual([{ number: 1 }]);
  });
});

describe("autoLink", () => {
  it("links new machines to empty slots with their number, but never one the log already knows", () => {
    const found = [
      { kind: "washer" as const, id: 1, deviceId: A },
      { kind: "washer" as const, id: 2, deviceId: B },
    ];

    const linked = autoLink(unlinkedLayout(), found, new Set([B]));

    expect(polledDevices(linked, null)).toEqual([{ kind: "washer", id: 1, deviceId: A }]);
  });
});

describe("applyLayoutEdit", () => {
  const current: AdminSlot[] = [
    { id: 1, area: "다산", kind: "washer", name: "1", maintenance: false, deviceId: A },
    { id: 2, area: "다산", kind: "washer", name: "2", maintenance: false, deviceId: null },
    { id: 1, area: "다산", kind: "dryer", name: "1", maintenance: false, deviceId: null },
  ];

  const smartThings = [
    { kind: "washer" as const, deviceId: A, label: "Washer 1" },
    { kind: "washer" as const, deviceId: B, label: "Washer 2" },
    { kind: "dryer" as const, deviceId: DRYER, label: "Dryer 1" },
  ];

  it("numbers by position, removes, marks maintenance and gives new machines ids no one has used", () => {
    const edit = applyLayoutEdit(
      {
        slots: [
          { ...current[0]!, name: "A", maintenance: true },
          { id: null, area: "율곡", kind: "washer", name: "9", maintenance: false, deviceId: B },
          current[2]!,
        ],
      },
      current,
      smartThings,
      { washer: [7], dryer: [] },
    );

    expect(edit).toEqual({
      ok: true,
      slots: [
        // Typed names are ignored: each machine is its place in the row.
        { ...current[0], name: "1", maintenance: true },
        { id: 8, area: "율곡", kind: "washer", name: "1", maintenance: false, deviceId: B },
        current[2],
      ],
    });
  });

  it("refuses a dryer linked as a washer, one device in two places, and ids it doesn't know", () => {
    const wrongKind = applyLayoutEdit(asRequest([{ ...current[1]!, deviceId: DRYER }]), current, smartThings, NONE);
    const twice = applyLayoutEdit(asRequest([current[0]!, { ...current[1]!, deviceId: A }]), current, smartThings, NONE);
    const unknown = applyLayoutEdit(asRequest([{ ...current[1]!, id: 5 }]), current, smartThings, NONE);

    expect(wrongKind.ok || twice.ok || unknown.ok).toBe(false);
  });

  it("keeps a link to a device the token no longer lists only where it already was", () => {
    const gone = [smartThings[1]!, smartThings[2]!];

    expect(applyLayoutEdit(asRequest(current), current, gone, NONE).ok).toBe(true);
    expect(
      applyLayoutEdit(
        asRequest([
          { ...current[0]!, deviceId: null },
          { ...current[1]!, deviceId: A },
        ]),
        current,
        gone,
        NONE,
      ).ok,
    ).toBe(false);
  });
});
