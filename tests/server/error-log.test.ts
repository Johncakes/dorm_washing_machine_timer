import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "@/lib/server/db";
import { MAX_ERRORS_PER_SOURCE, captureConsoleErrors, loggedErrors, recordError, releaseConsoleErrors } from "@/lib/server/error-log";
import { adoptToken, pollOnce, resetPoller, startPoller, usageLog } from "@/lib/server/poller";
import { SESSION_KEY, SESSION_MACHINES, TOKEN, healthySamsung, mockSamsung } from "../helpers";

const DAY = 24 * 60 * 60 * 1000;

let db: DatabaseSync;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  releaseConsoleErrors();
  vi.restoreAllMocks();
});

describe("recordError", () => {
  it("counts a repeated error on one line, and the same message from elsewhere apart", () => {
    recordError(db, { source: "server", text: "Error: broken\n    at a (/a.js:1:1)" }, 1000);
    recordError(db, { source: "server", text: "Error: broken\n    at a (/a.js:1:1)" }, 2000);
    recordError(db, { source: "server", text: "Error: broken\n    at b (/b.js:1:1)" }, 3000);

    expect(loggedErrors(db)).toMatchObject([
      { count: 1, detail: "    at b (/b.js:1:1)" },
      { count: 2, message: "Error: broken", firstAt: new Date(1000).toISOString(), lastAt: new Date(2000).toISOString() },
    ]);
  });

  it("drops errors not seen for 30 days", () => {
    recordError(db, { source: "server", text: "old" }, 0);
    recordError(db, { source: "server", text: "new" }, 31 * DAY);

    expect(loggedErrors(db).map((error) => error.message)).toEqual(["new"]);
  });

  it("caps each source on its own, so browser errors can't push out the server's", () => {
    recordError(db, { source: "server", text: "server" }, 0);

    for (let i = 0; i < MAX_ERRORS_PER_SOURCE + 5; i++) recordError(db, { source: "browser", text: `browser ${i}` }, i + 1);

    const errors = loggedErrors(db);

    expect(errors).toHaveLength(MAX_ERRORS_PER_SOURCE + 1);
    expect(errors.at(-1)?.message).toBe("server");
  });
});

describe("captureConsoleErrors", () => {
  it("prints as before and records the message with its stack", () => {
    const print = vi.spyOn(console, "error").mockImplementation(() => {});

    captureConsoleErrors(() => db);
    captureConsoleErrors(() => db);
    console.error("(node:1) ExperimentalWarning: SQLite is an experimental feature");
    console.error("[laundry] push delivery failed:", new Error("nope"));

    expect(print).toHaveBeenCalledTimes(2);
    expect(loggedErrors(db)).toMatchObject([{ source: "server", message: "push delivery failed: Error: nope", count: 1 }]);
    expect(loggedErrors(db)[0]?.detail).toContain("error-log.test.ts");
  });

  it("still prints when the log is closed", () => {
    const print = vi.spyOn(console, "error").mockImplementation(() => {});

    captureConsoleErrors(() => db);
    db.close();
    console.error("late");

    expect(print).toHaveBeenCalledWith("late");
  });
});

describe("a failing Samsung", () => {
  it("is recorded once per failure, not once per poll", async () => {
    vi.stubEnv("LAUNDRY_SESSION_KEY", SESSION_KEY);
    vi.spyOn(console, "error").mockImplementation(() => {});
    resetPoller();
    healthySamsung();
    await startPoller(":memory:");
    await adoptToken(TOKEN, SESSION_MACHINES, []);
    captureConsoleErrors(usageLog);

    mockSamsung(() => new Response("", { status: 500 }));
    await pollOnce();
    await pollOnce();

    const log = usageLog();

    expect(log && loggedErrors(log)).toMatchObject([{ message: expect.stringContaining("could not read the machines of"), count: 1 }]);
    resetPoller();
  });
});
