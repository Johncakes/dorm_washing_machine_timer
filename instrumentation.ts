/** Starts the background poller that logs machine usage, once per server start. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { startPoller, usageLog } = await import("./lib/server/poller");
  const { captureConsoleErrors } = await import("./lib/server/error-log");

  captureConsoleErrors(usageLog);
  await startPoller();
}
