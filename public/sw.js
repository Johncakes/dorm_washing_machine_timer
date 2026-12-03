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

// Tapping the notification focuses an open dashboard, or opens one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url.startsWith(self.location.origin));

      return open ? open.focus() : self.clients.openWindow(url);
    }),
  );
});
