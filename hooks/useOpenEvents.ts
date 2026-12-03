"use client";

import { useEffect } from "react";
import { FROM_PUSH, NOTIFICATION_CLICK_MESSAGE, displayMode, track } from "@/lib/laundry/analytics";

/**
 * Tracks how the dashboard was opened: once per load as an app or in a browser,
 * and each time a notification brings it up, whether that opened a new window
 * (?from=push, removed again so a reload doesn't count twice) or focused this one.
 */
export function useOpenEvents() {
  useEffect(() => {
    track("app-open", { mode: displayMode() });

    const url = new URL(window.location.href);

    if (url.searchParams.get("from") === FROM_PUSH) {
      track("push-open", { window: "new" });
      url.searchParams.delete("from");
      window.history.replaceState(window.history.state, "", url);
    }

    // In-app browsers (KakaoTalk, Instagram, ...) on iPhone have no service worker at all. Checked with `in`,
    // because the minifier drops a plain `if (!navigator.serviceWorker)` and the page then crashes there.
    const worker = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;

    if (!worker) return;

    const onMessage = (event: MessageEvent<{ type?: string } | null>) => {
      if (event.data?.type === NOTIFICATION_CLICK_MESSAGE) track("push-open", { window: "existing" });
    };

    worker.addEventListener("message", onMessage);

    return () => worker.removeEventListener("message", onMessage);
  }, []);
}
