import { reportError } from "@/lib/laundry/report-error";

// Runs before React starts, so errors while the page comes up are reported too.
window.addEventListener("error", (event) => reportError(event.error ?? event.message));

window.addEventListener("unhandledrejection", (event) => reportError(event.reason));
