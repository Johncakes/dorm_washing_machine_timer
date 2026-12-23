import { MAX_REPORT_MESSAGE, MAX_REPORT_PAGE, MAX_REPORT_STACK } from "./schemas";
import type { BrowserError } from "./types";

/** Reports sent per page load at most, so an error in a loop doesn't flood the server. */
const MAX_REPORTS = 5;

/** Not faults of this site: browser extensions, and what browsers say when they hide or skip something harmless. */
const IGNORED = /(chrome|moz|safari-web)-extension:\/\/|^Script error\.?$|ResizeObserver loop/;

const reported = new Set<string>();

/** Sends an error to the admin's error log. Never throws. The page is sent without its query. */
export function reportError(cause: unknown) {
  try {
    const error = cause instanceof Error ? cause : null;
    const message = (error ? `${error.name}: ${error.message}` : String(cause)).slice(0, MAX_REPORT_MESSAGE);
    // Chrome repeats the message at the top of the stack; Safari and Firefox don't.
    const stack = (error?.stack ?? "").replace(`${error?.name}: ${error?.message}`, "").trim().slice(0, MAX_REPORT_STACK);

    if (IGNORED.test(message) || IGNORED.test(stack) || reported.has(message) || reported.size >= MAX_REPORTS) return;

    reported.add(message);

    const body: BrowserError = { message, stack, page: location.pathname.slice(0, MAX_REPORT_PAGE) };

    void fetch("/api/laundry/errors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Reporting must never cause an error of its own.
  }
}

/** Test helper. */
export function resetReports() {
  reported.clear();
}
