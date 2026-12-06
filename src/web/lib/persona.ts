// The mascot's status lines. A persona only changes the wording; the facts (tool name, time)
// always come from the real state.

export type Mood = "idle" | "thinking" | "tool" | "waiting" | "done" | "error";

export interface LineContext {
	tool?: string;
	detail?: string;
	seconds?: number;
}

type Persona = Record<Mood, (c: LineContext) => string[]>;

const tool = (c: LineContext) => (c.detail ? `${c.tool}: ${c.detail}` : c.tool ?? "a tool");

export const PERSONAS: Record<string, { label: string; lines: Persona }> = {
	default: {
		label: "Friendly",
		lines: {
			idle: () => ["Ready when you are.", "What are we doing next?"],
			thinking: () => ["Thinking it through…", "Reading the context…", "Working out a plan…"],
			tool: (c) => [`Running ${tool(c)}`],
			waiting: () => ["Your call. I'll wait.", "Need a yes or no from you."],
			done: (c) => [c.seconds ? `Done in ${c.seconds} s.` : "Done.", "Finished. Have a look."],
			error: () => ["That failed. Details below.", "Something broke. Details below."],
		},
	},
	dry: {
		label: "Dry",
		lines: {
			idle: () => ["Idle. Not complaining.", "Standing by."],
			thinking: () => ["Thinking. One of us has to.", "Considering several bad ideas…"],
			tool: (c) => [`${tool(c)}. Stand back.`],
			waiting: () => ["Waiting on a human. Classic.", "Your move."],
			done: (c) => [c.seconds ? `Done in ${c.seconds} s. You're welcome.` : "Done. Obviously."],
			error: () => ["That went poorly.", "Failed. Not my finest work."],
		},
	},
	plain: {
		label: "Plain",
		lines: {
			idle: () => ["Idle"],
			thinking: () => ["Thinking"],
			tool: (c) => [tool(c)],
			waiting: () => ["Waiting for you"],
			done: (c) => [c.seconds ? `Done · ${c.seconds} s` : "Done"],
			error: () => ["Failed"],
		},
	},
};

export function line(persona: string, mood: Mood, c: LineContext, seed: number): string {
	const p = PERSONAS[persona] ?? PERSONAS.default!;
	const options = p.lines[mood](c);
	return options[seed % options.length]!;
}
