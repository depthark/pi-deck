// The session tree and the model's settings: every user message across branches (switch to one),
// and model plus thinking level for screens where the header has no room for them.
import { useEffect, useState } from "react";
import type { TreeNode } from "../../shared/protocol.ts";
import { setSessionModel } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { toast, useStore } from "../lib/store.ts";
import { Sheet } from "./ui.tsx";

const NO_MODELS: never[] = [];
const select = "min-h-9 min-w-0 rounded-lg border border-line bg-bg px-2 text-[14px] outline-none focus:border-brand";

export async function setThinking(key: string, level: string): Promise<void> {
	try {
		await api.post(`/api/sessions/${key}/thinking`, { level });
	} catch (e) {
		toast((e as Error).message, "error");
	}
}

/** Model and thinking level of a pi-deck session. `compact` drops the labels (for the header). */
export function ModelControls({ sessionKey, busy, compact }: { sessionKey: string; busy: boolean; compact?: boolean }) {
	const models = useStore((s) => s.status?.pi.models ?? NO_MODELS);
	const state = useStore((s) => s.views[sessionKey]?.state);
	const model = state?.model;
	const thinking = state?.thinking;
	const id = compact ? "h" : "m";
	return (
		<div className={compact ? "flex items-center gap-1.5" : "grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2"}>
			{models.length > 1 && (
				<>
					<label htmlFor={`${id}-model`} className={compact ? "sr-only" : "text-[13px] font-medium text-muted"}>
						Model
					</label>
					<select id={`${id}-model`} value={model ?? ""} disabled={busy} onChange={(e) => void setSessionModel(sessionKey, e.target.value)} className={`${select} ${compact ? "max-w-44 truncate" : ""}`}>
						{models.map((m) => (
							<option key={`${m.provider}/${m.id}`} value={`${m.provider}/${m.id}`}>
								{m.name}
							</option>
						))}
					</select>
				</>
			)}
			{thinking && thinking.levels.length > 1 && (
				<>
					<label htmlFor={`${id}-thinking`} className={compact ? "sr-only" : "text-[13px] font-medium text-muted"}>
						Thinking
					</label>
					<select id={`${id}-thinking`} value={thinking.level} disabled={busy} onChange={(e) => void setThinking(sessionKey, e.target.value)} className={select} title="Thinking level">
						{thinking.levels.map((l) => (
							<option key={l} value={l}>
								{compact ? `Thinking: ${l}` : l}
							</option>
						))}
					</select>
				</>
			)}
		</div>
	);
}

export function BranchesSheet({ sessionKey, onClose }: { sessionKey: string; onClose: () => void }) {
	const [nodes, setNodes] = useState<TreeNode[] | null>(null);
	const [error, setError] = useState<string>();
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		api.get<{ nodes: TreeNode[] }>(`/api/sessions/${sessionKey}/tree`).then((r) => setNodes(r.nodes), (e) => setError((e as Error).message));
	}, [sessionKey]);

	async function go(id: string) {
		setBusy(true);
		try {
			await api.post(`/api/sessions/${sessionKey}/tree`, { id });
			onClose();
		} catch (e) {
			setError((e as Error).message);
			setBusy(false);
		}
	}

	const branched = nodes?.some((n) => !n.current);
	return (
		<Sheet title="Branches" onClose={onClose} wide>
			<div className="flex flex-col gap-2">
				<p className="text-[14px] text-muted">
					{branched ? "Every message across the branches of this conversation. Pick one to continue from its branch." : "One branch so far. Edit an earlier message to start another; this one stays here."}
				</p>
				{error && (
					<p role="alert" className="text-bad">
						{error}
					</p>
				)}
				{!nodes ? (
					!error && <p className="text-muted">Loading…</p>
				) : (
					<ol className="flex flex-col">
						{nodes.map((n) => (
							<li key={n.id} style={{ paddingLeft: `${Math.min(n.depth, 6) * 14}px` }}>
								<button
									type="button"
									disabled={busy || n.current}
									onClick={() => void go(n.id)}
									aria-current={n.current ? "step" : undefined}
									className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left hover:bg-sunken disabled:cursor-default disabled:opacity-100 disabled:hover:bg-transparent"
								>
									<span className={`size-2 flex-none rounded-full ${n.current ? "bg-brand" : "border border-faint"}`} aria-hidden="true" />
									<span className={`min-w-0 flex-1 truncate text-[14px] ${n.current ? "" : "text-muted"}`}>{n.text || "(image)"}</span>
									{n.current && <span className="flex-none text-[12px] text-faint">current</span>}
								</button>
							</li>
						))}
					</ol>
				)}
			</div>
		</Sheet>
	);
}
