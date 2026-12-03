/** Starts the background poller that logs machine usage, once per server start. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { startPoller } = await import("./lib/server/poller");

  await startPoller();
}
