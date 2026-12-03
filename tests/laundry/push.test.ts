import { describe, expect, it } from "vitest";
import { alertOffer, cardBell, pushSupportOf, toKeyBytes } from "@/lib/laundry/push";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

describe("pushSupportOf", () => {
  it("says iPhone and iPad Safari need the home screen first", () => {
    expect(pushSupportOf({ hasPush: false, userAgent: IPHONE, maxTouchPoints: 5 })).toBe("needs-install");
    // iPadOS reports a Mac user agent.
    expect(pushSupportOf({ hasPush: false, userAgent: MAC, maxTouchPoints: 5 })).toBe("needs-install");
    expect(pushSupportOf({ hasPush: true, userAgent: IPHONE, maxTouchPoints: 5 })).toBe("supported");
  });

  it("says other browsers without push are unsupported", () => {
    expect(pushSupportOf({ hasPush: false, userAgent: MAC, maxTouchPoints: 0 })).toBe("unsupported");
  });
});

describe("toKeyBytes", () => {
  it("decodes base64url without padding", () => {
    expect([...toKeyBytes("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
  });
});

describe("alertOffer", () => {
  it("offers the toggle beside the remaining time, or says why there is none", () => {
    expect(alertOffer("supported", "running")).toBe("toggle");
    expect(alertOffer("supported", "paused")).toBe("toggle");
    // iPhone Safari gets the same toggle; it opens the install guide.
    expect(alertOffer("needs-install", "running")).toBe("install");
    expect(alertOffer("unsupported", "running")).toBe("unsupported");
    expect(alertOffer("unsupported", "paused")).toBeNull();
    expect(alertOffer("server-off", "running")).toBeNull();
    expect(alertOffer("checking", "running")).toBeNull();
    expect(alertOffer("supported", "ready")).toBeNull();
  });
});

describe("cardBell", () => {
  it("offers a crossed-out bell on running machines and fills it while alerts are on", () => {
    expect(cardBell("supported", false, "running")).toBe("off");
    expect(cardBell("needs-install", false, "running")).toBe("off");
    expect(cardBell("supported", true, "paused")).toBe("on");
    expect(cardBell("supported", false, "paused")).toBeNull();
    expect(cardBell("supported", false, "ready")).toBeNull();
  });

  it("shows no bell where alerts can't work", () => {
    expect(cardBell("unsupported", false, "running")).toBeNull();
    expect(cardBell("server-off", true, "running")).toBeNull();
    expect(cardBell("checking", false, "running")).toBeNull();
  });
});
