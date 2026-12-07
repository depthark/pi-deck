// Real URLs (/s/<key>, /status, /inbox, /settings) so the back button, swipe back and
// notification links all work. The server answers every app path with index.html.
import { getState, type Route, setState } from "./store.ts";

export function parse(pathname: string): Route {
	const m = /^\/s\/([A-Za-z0-9_-]+)$/.exec(pathname);
	if (m) return { name: "session", key: m[1]! };
	if (pathname === "/agents") return { name: "agents" };
	if (pathname === "/status") return { name: "status" };
	if (pathname === "/inbox") return { name: "inbox" };
	if (pathname === "/settings") return { name: "settings" };
	if (pathname === "/quick") return { name: "quick" };
	return { name: "list" };
}

export function pathOf(r: Route): string {
	switch (r.name) {
		case "session":
			return `/s/${r.key}`;
		case "list":
			return "/";
		default:
			return `/${r.name}`;
	}
}

export function navigate(r: Route, replace = false): void {
	const p = pathOf(r);
	if (location.pathname !== p) {
		if (replace) history.replaceState(null, "", p);
		else history.pushState(null, "", p);
	}
	setState({ route: r });
}

export function back(): void {
	// Inside the app history goes back; a deep link (opened from a notification) goes to the list.
	if (history.length > 1 && getState().route.name !== "list") history.back();
	else navigate({ name: "list" }, true);
}

export function initRouter(): void {
	setState({ route: parse(location.pathname) });
	addEventListener("popstate", () => setState({ route: parse(location.pathname) }));
}
