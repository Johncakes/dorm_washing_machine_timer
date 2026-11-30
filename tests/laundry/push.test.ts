import { describe, expect, it } from "vitest";
import { pushHint, pushSupportOf, toKeyBytes } from "@/lib/laundry/push";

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

describe("pushHint", () => {
  it("explains what the button does, or why there is none", () => {
    // iPhone Safari gets the same button and line; the button opens the install guide.
    expect(pushHint("needs-install", false, "running")).toBe("시간이 늘어나거나 작동이 끝나면 알림을 받을 수 있어요.");
    expect(pushHint("unsupported", false, "running")).toBe("이 브라우저는 알림을 지원하지 않아요.");
    expect(pushHint("supported", true, "running")).toBe("시간이 늘어나거나 끝나면 이 기기로 알려 드려요.");
    expect(pushHint("supported", false, "running")).toBe("시간이 늘어나거나 작동이 끝나면 알림을 받을 수 있어요.");
    expect(pushHint("supported", false, "ready")).toBeNull();
    expect(pushHint("server-off", false, "running")).toBeNull();
  });
});
