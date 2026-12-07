// What an agent is doing, in the same words and marks everywhere: the session list, the board
// and the panels. Needs you and Failed come first: they wait for a person.
import type { SessionSummary } from "../../shared/protocol.ts";
import { Check } from "./Icons.tsx";

export type AgentState = "waiting" | "error" | "working" | "done" | "idle";

export const STATE_LABEL: Record<AgentState, string> = { waiting: "Needs you", error: "Failed", working: "Working", done: "Done", idle: "Idle" };
export const STATE_TEXT: Record<AgentState, string> = { waiting: "text-warn", error: "text-bad", working: "text-brand", done: "text-ok", idle: "text-faint" };
/** Order on the board: what needs a person first. */
export const STATE_RANK: Record<AgentState, number> = { waiting: 0, error: 1, working: 2, done: 3, idle: 4 };

export function agentState(s: SessionSummary): AgentState {
	if (s.status === "waiting") return "waiting";
	if (s.status === "error") return "error";
	if (s.status === "thinking" || s.status === "tool") return "working";
	return s.done ? "done" : "idle";
}

/** The mark alone; `quiet` hides it for idle (the list), the board shows a hollow ring. */
export function StateMark({ state, quiet }: { state: AgentState; quiet?: boolean }) {
	const label = STATE_LABEL[state];
	switch (state) {
		case "working":
			return <span className="spinner h-3 w-3 flex-none self-center border-[1.5px] text-brand" role="img" aria-label={label} />;
		case "waiting":
			return <span className="h-2.5 w-2.5 flex-none self-center rounded-full bg-warn" role="img" aria-label={label} />;
		case "error":
			return <span className="h-2.5 w-2.5 flex-none self-center rounded-full bg-bad" role="img" aria-label={label} />;
		case "done":
			return <Check size={14} className="flex-none self-center text-ok" strokeWidth={2.6} role="img" aria-hidden={false} aria-label={label} />;
		default:
			return quiet ? null : <span className="h-2.5 w-2.5 flex-none self-center rounded-full border-[1.5px] border-faint" role="img" aria-label={label} />;
	}
}
