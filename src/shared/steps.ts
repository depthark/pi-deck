// Text helpers used on both sides: the server for the board's "last step", the app for steps.

/** One line describing a tool call, e.g. "npm test" for bash or the path for read/edit. */
export function toolSummary(name: string, args: unknown): string {
	const a = (args ?? {}) as Record<string, unknown>;
	const pick = a.command ?? a.path ?? a.file_path ?? a.pattern ?? a.query ?? a.url ?? a.code;
	if (typeof pick === "string") return pick.replace(/\s+/g, " ").slice(0, 160);
	const first = Object.values(a).find((v) => typeof v === "string") as string | undefined;
	return first ? first.replace(/\s+/g, " ").slice(0, 160) : name;
}

/** The first line of a reply that says something, for a one-line preview. */
export function firstLine(text: string, max = 160): string {
	const line = text
		.split("\n")
		.map((l) =>
			l
				.replace(/^[#>*\-\s]+/, "")
				.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
				.replace(/\*\*|__|`/g, "")
				.replace(/\*(\S[^*]*)\*/g, "$1")
				.trim(),
		)
		.find(Boolean) ?? "";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
