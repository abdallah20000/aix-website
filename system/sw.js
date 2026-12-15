// نظام AIX — service worker: Web Push + install. No offline data caching (data is always live).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
// network as usual. Never answer or cache /api/sb/* (the Supabase proxy): a handler that does not call respondWith leaves it to the browser.
self.addEventListener("fetch", e => { if (new URL(e.request.url).pathname.startsWith("/api/sb/")) return; });

self.addEventListener("push", e => {
  let n = {};
  try { n = e.data ? e.data.json() : {}; } catch { n = { title: "نظام AIX", body: e.data && e.data.text() }; }
  const task = n.ref && n.ref.task, kind = n.kind || (n.notification && n.notification.kind);
  e.waitUntil(self.registration.showNotification((kind === "task.reminder" ? "🗓️ " : "") + (n.title || "نظام AIX"), {
    body: n.body || "", icon: "icon-192.png", badge: "icon-192.png", dir: "rtl", lang: "ar",
    tag: n.id || undefined, data: { url: kind === "task.reminder" ? "./#agenda" : task ? "./#task/" + task : n.ref && n.ref.route ? "./#" + n.ref.route : "./#notifications" }
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL(e.notification.data && e.notification.data.url || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.startsWith(self.registration.scope)) { c.navigate(url); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
