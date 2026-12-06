// pi-deck service worker: push notifications, and the app shell offline.
// The API is never cached: it needs the PC, and stale agent output would mislead.
const SHELL = "pi-deck-shell-v1";

self.addEventListener("install", (event) => {
	event.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/", "/manifest.webmanifest", "/icons/icon.svg"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k))))
			.then(() => self.clients.claim()),
	);
});

self.addEventListener("fetch", (event) => {
	const url = new URL(event.request.url);
	if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname === "/ws") return;
	if (url.pathname.startsWith("/assets/")) {
		// Hashed file names never change: cache first.
		event.respondWith(
			caches.match(event.request).then(
				(hit) =>
					hit ||
					fetch(event.request).then((res) => {
						if (res.ok) {
							const copy = res.clone();
							caches.open(SHELL).then((c) => c.put(event.request, copy));
						}
						return res;
					}),
			),
		);
		return;
	}
	if (event.request.mode === "navigate") {
		// Network first so a new version shows at once; the cached shell when offline.
		event.respondWith(
			fetch(event.request)
				.then((res) => {
					const copy = res.clone();
					caches.open(SHELL).then((c) => c.put("/", copy));
					return res;
				})
				.catch(() => caches.match("/")),
		);
	}
});

self.addEventListener("push", (event) => {
	let n = {};
	try {
		n = event.data ? event.data.json() : {};
	} catch {
		n = { title: "pi-deck", body: event.data ? event.data.text() : "" };
	}
	event.waitUntil(
		self.registration.showNotification(n.title || "pi-deck", {
			body: n.body || "",
			tag: n.sessionKey ? `s-${n.sessionKey}` : n.id,
			renotify: true,
			icon: "/icons/icon-192.png",
			badge: "/icons/badge-96.png",
			data: { key: n.sessionKey },
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const key = event.notification.data && event.notification.data.key;
	const target = key ? `/s/${key}` : "/inbox";
	event.waitUntil(
		self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
			for (const c of list) {
				if ("focus" in c) {
					c.postMessage({ type: "open", key });
					return c.focus();
				}
			}
			return self.clients.openWindow(target);
		}),
	);
});
