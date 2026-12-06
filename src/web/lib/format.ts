export function ago(ts: number): string {
	const s = Math.round((Date.now() - ts) / 1000);
	if (s < 45) return "now";
	const m = Math.round(s / 60);
	if (m < 60) return `${m} min`;
	const h = Math.round(m / 60);
	if (h < 24) return `${h} h`;
	const d = Math.round(h / 24);
	if (d < 7) return `${d} d`;
	return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export const clock = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export function duration(ms: number): string {
	if (ms < 1000) return `${ms} ms`;
	const s = ms / 1000;
	if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
	return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function tokens(n: number): string {
	if (n < 1000) return String(n);
	if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
	return `${(n / 1_000_000).toFixed(1)}M`;
}

export const cost = (usd: number) => (usd <= 0 ? "" : usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`);

/** Last path segment, for showing a working folder compactly. */
export const folder = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** One line describing a tool call, e.g. "npm test" for bash or the path for read/edit. */
export function toolSummary(name: string, args: unknown): string {
	const a = (args ?? {}) as Record<string, unknown>;
	const pick = a.command ?? a.path ?? a.file_path ?? a.pattern ?? a.query ?? a.url ?? a.code;
	if (typeof pick === "string") return pick.replace(/\s+/g, " ").slice(0, 160);
	const first = Object.values(a).find((v) => typeof v === "string") as string | undefined;
	return first ? first.replace(/\s+/g, " ").slice(0, 160) : name;
}
