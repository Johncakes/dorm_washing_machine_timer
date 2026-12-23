// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reportError, resetReports } from "@/lib/laundry/report-error";
import { BrowserErrorSchema } from "@/lib/laundry/schemas";

const fetchMock = vi.fn<typeof fetch>();

const sent = () => fetchMock.mock.calls.map(([, init]) => BrowserErrorSchema.parse(JSON.parse(String(init?.body))));

beforeEach(() => {
  resetReports();
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});

describe("reportError", () => {
  it("sends the error and the page's path, without its query", () => {
    window.history.replaceState(null, "", "/admin?code=secret");
    reportError(new TypeError("broken"));

    expect(sent()).toMatchObject([{ message: "TypeError: broken", page: "/admin" }]);
    expect(sent()[0]?.stack).toContain("report-error.test.ts");
  });

  it("accepts anything thrown, sends each error once and at most five a page", () => {
    reportError("just text");
    reportError("just text");
    reportError(undefined);

    for (let i = 0; i < 10; i++) reportError(new Error(`error ${i}`));

    expect(sent()).toHaveLength(5);
  });

  it("skips browser extensions and harmless browser messages", () => {
    const extension = new Error("x");
    extension.stack = "at chrome-extension://abc/content.js:1:1";

    reportError(extension);
    reportError("Script error.");
    reportError("ResizeObserver loop completed with undelivered notifications.");

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
