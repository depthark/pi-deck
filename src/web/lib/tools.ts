// What a tool call did, in words: "Read src/app.ts", "Edited config.json +4 −1", "Ran npm test".
// Known pi tools get a verb and a target; anything else (extensions, MCP) falls back to its name.

export type StepKind = "read" | "edit" | "write" | "run" | "search" | "web" | "agent" | "other";

export interface Step {
	kind: StepKind;
	/** "Read" / "Reading"… */
	verb: string;
	/** Path, command, pattern or the first string argument. */
	target: string;
	/** Lines added and removed, for edits and writes. */
	added?: number;
	removed?: number;
}

type Args = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const oneLine = (s: string, max = 200) => s.replace(/\s+/g, " ").trim().slice(0, max);
const lines = (s: string) => (s ? s.replace(/\n$/, "").split("\n").length : 0);

/** Tool names that run another agent: their cards show the task and the agent's answer. */
export const isAgentTool = (name: string) => /^(sub_?agents?|task|agent|delegate|spawn_?agent|run_?agent|parallel_?agents?)$/i.test(name);

export function edits(args: unknown): { oldText: string; newText: string }[] {
	const a = (args ?? {}) as Args;
	let e: unknown = a.edits;
	if (typeof e === "string") {
		try {
			e = JSON.parse(e);
		} catch {
			e = [];
		}
	}
	if (!Array.isArray(e)) e = a.oldText !== undefined ? [a] : [];
	return (e as Args[]).filter((x) => x && typeof x === "object").map((x) => ({ oldText: str(x.oldText ?? x.old_string), newText: str(x.newText ?? x.new_string) }));
}

export function describe(name: string, args: unknown, running: boolean): Step {
	const a = (args ?? {}) as Args;
	const n = name.toLowerCase();
	const path = str(a.path ?? a.file_path ?? a.filePath);
	const v = (past: string, now: string) => (running ? now : past);
	if (isAgentTool(name)) return { kind: "agent", verb: v("Agent", "Agent working"), target: oneLine(str(a.description ?? a.task ?? a.prompt ?? a.goal ?? a.title)) };
	switch (n) {
		case "read":
			return { kind: "read", verb: v("Read", "Reading"), target: path + (a.offset ? ` (from line ${a.offset})` : "") };
		case "edit": {
			// Counted from the line diff: an edit that replaces a whole block changes only some lines.
			let added = 0;
			let removed = 0;
			for (const x of edits(a))
				for (const l of diffLines(x.oldText, x.newText)) {
					if (l.t === "add") added++;
					else if (l.t === "del") removed++;
				}
			return { kind: "edit", verb: v("Edited", "Editing"), target: path, added, removed };
		}
		case "write":
			return { kind: "write", verb: v("Wrote", "Writing"), target: path, added: lines(str(a.content)) };
		case "bash":
		case "powershell":
		case "shell":
		case "exec":
		case "terminal":
			return { kind: "run", verb: v("Ran", "Running"), target: oneLine(str(a.command)) };
		case "codemode":
			return { kind: "run", verb: v("Ran code", "Running code"), target: oneLine(str(a.code ?? a.script)) };
		case "grep":
			return { kind: "search", verb: v("Searched", "Searching"), target: [str(a.pattern), str(a.path)].filter(Boolean).join(" in ") };
		case "find":
		case "glob":
			return { kind: "search", verb: v("Found files", "Finding files"), target: [str(a.pattern), str(a.path)].filter(Boolean).join(" in ") };
		case "ls":
			return { kind: "search", verb: v("Listed", "Listing"), target: path || "." };
	}
	if (/search/.test(n) && (a.query !== undefined || a.q !== undefined)) return { kind: "web", verb: v("Searched the web", "Searching the web"), target: oneLine(str(a.query ?? a.q)) };
	if (/fetch|web|browse|url/.test(n)) return { kind: "web", verb: v("Fetched", "Fetching"), target: oneLine(str(a.url ?? a.query)) };
	const first = Object.values(a).find((x) => typeof x === "string") as string | undefined;
	return { kind: "other", verb: name, target: oneLine(first ?? "") };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const PHRASE: Record<StepKind, (n: number) => string> = {
	read: (n) => `read ${plural(n, "file", "files")}`,
	edit: (n) => `edited ${plural(n, "file", "files")}`,
	write: (n) => `wrote ${plural(n, "file", "files")}`,
	run: (n) => `ran ${plural(n, "command", "commands")}`,
	search: (n) => (n === 1 ? "searched once" : `searched ${n} times`),
	web: (n) => plural(n, "web lookup", "web lookups"),
	agent: (n) => plural(n, "agent", "agents"),
	other: (n) => plural(n, "step", "steps"),
};

/** "Read 3 files, edited 2 files, ran 4 commands" for a run of steps. */
export function summarize(steps: Step[]): string {
	const count = new Map<StepKind, number>();
	for (const s of steps) count.set(s.kind, (count.get(s.kind) ?? 0) + 1);
	// Steps without a known verb go last, as "and N more steps" when something came before.
	const other = count.get("other");
	count.delete("other");
	const parts = [...count.entries()].map(([k, n]) => PHRASE[k](n));
	if (other) parts.push(parts.length ? `and ${plural(other, "more step", "more steps")}` : PHRASE.other(other));
	const s = parts.join(", ").replace(/, and /, " and ");
	return s.charAt(0).toUpperCase() + s.slice(1);
}

/** describe() for a chat item, computed once per item object: the list re-renders on every
 *  streamed token, and an edit's counts come from a line diff. Items are replaced, never
 *  mutated, so the object is the cache key. */
const cache = new WeakMap<object, Step>();
export function stepOf(item: { name: string; args: unknown; status: string }): Step {
	let s = cache.get(item);
	if (!s) cache.set(item, (s = describe(item.name, item.args, item.status === "running")));
	return s;
}

// ---------------------------------------------------------------- diff

export type DiffLine = { t: "same" | "add" | "del"; s: string };

/** Line diff of two texts (LCS). Long texts fall back to "all removed, all added". */
export function diffLines(a: string, b: string): DiffLine[] {
	const x = a ? a.replace(/\n$/, "").split("\n") : [];
	const y = b ? b.replace(/\n$/, "").split("\n") : [];
	if (x.length * y.length > 250_000) return [...x.map((s) => ({ t: "del" as const, s })), ...y.map((s) => ({ t: "add" as const, s }))];
	const m = x.length;
	const n = y.length;
	const L = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
	for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < m && j < n) {
		if (x[i] === y[j]) (out.push({ t: "same", s: x[i]! }), i++, j++);
		else if (L[i + 1]![j]! >= L[i]![j + 1]!) out.push({ t: "del", s: x[i++]! });
		else out.push({ t: "add", s: y[j++]! });
	}
	while (i < m) out.push({ t: "del", s: x[i++]! });
	while (j < n) out.push({ t: "add", s: y[j++]! });
	return out;
}

/** Strips terminal color codes from command output. */
export const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
