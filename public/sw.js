// Service worker for "this machine finished" notifications. The server sends a
// JSON payload { title, body, tag, url } (see lib/server/push.ts finishedPayload; body may be empty).

self.addEventListener("push", (event) => {
  let data = {};

  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }

  event.waitUntil(
    self.registration.showNotification(data.title || "세탁 모니터링", {
      body: data.body || "",
      tag: data.tag,
      renotify: Boolean(data.tag),
      icon: "/apple-icon.png",
      badge: "/icon.png",
      data: { url: data.url || "/" },
    }),
  );
});

// Tapping the notification focuses an open dashboard, or opens one. Either way the
// page learns it came from a notification, for the usage count (hooks/useOpenEvents.ts).
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const url = new URL(event.notification.data?.url || "/", self.location.origin);

  url.searchParams.set("from", "push");

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url.startsWith(self.location.origin));

      if (!open) return self.clients.openWindow(url.href);

      open.postMessage({ type: "laundry-notification-click" });

      return open.focus();
    }),
  );
});
