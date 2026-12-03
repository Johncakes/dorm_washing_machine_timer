import { beforeEach, describe, expect, it, vi } from "vitest";

/** A fresh copy of the module, so each test starts with an empty queue. */
async function loadAnalytics() {
  vi.resetModules();

  return import("@/lib/laundry/analytics");
}

describe("usage events", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
  });

  it("sends right away once the tracker has loaded", async () => {
    const sent: unknown[][] = [];

    vi.stubGlobal("window", { umami: { track: (...args: unknown[]) => sent.push(args) } });

    const { track } = await loadAnalytics();

    track("alert-on", { kind: "washer" });

    expect(sent).toEqual([["alert-on", { kind: "washer" }]]);
  });

  it("holds events from before the tracker loads and sends them in order", async () => {
    const { flushQueued, track } = await loadAnalytics();
    const sent: unknown[][] = [];

    track("app-open", { mode: "app" });
    track("push-open", { window: "new" });
    window.umami = { track: (...args: unknown[]) => sent.push(args) };
    flushQueued();
    flushQueued();

    expect(sent).toEqual([
      ["app-open", { mode: "app" }],
      ["push-open", { window: "new" }],
    ]);
  });

  it("keeps at most 20 waiting events when the tracker never loads", async () => {
    const { flushQueued, track } = await loadAnalytics();
    const sent: unknown[][] = [];

    for (let i = 0; i < 30; i++) track("machine-open", { kind: "dryer", area: "다산", status: "running" });
    window.umami = { track: (...args: unknown[]) => sent.push(args) };
    flushQueued();

    expect(sent).toHaveLength(20);
  });

  it("does nothing on the server", async () => {
    vi.stubGlobal("window", undefined);

    const { track } = await loadAnalytics();

    expect(() => track("install-guide", {})).not.toThrow();
  });
});
