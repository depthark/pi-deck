// Name, pin, color and delete of a session: from the ⋯ button in the list and in the chat header.
import { type ReactNode, useState } from "react";
import type { SessionColor, SessionSummary } from "../../shared/protocol.ts";
import { SESSION_COLORS } from "../../shared/protocol.ts";
import { deleteSession, setSessionMeta } from "../lib/actions.ts";
import { toast } from "../lib/store.ts";
import { Check, Pin, Trash } from "./Icons.tsx";
import { Button, Sheet } from "./ui.tsx";

const COLOR_NAME: Record<SessionColor, string> = { red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", blue: "Blue", purple: "Purple" };

/** The session's color as a CSS value, for dots and bars. */
export const colorVar = (c: SessionColor) => `var(--tag-${c})`;

export function SessionMenu({ s, onClose, actions = [], rowActions, extra }: { s: SessionSummary; onClose: () => void; actions?: { label: string; icon: ReactNode; onClick: () => void }[]; rowActions?: ReactNode; extra?: ReactNode }) {
	const [title, setTitle] = useState(s.title);
	const [busy, setBusy] = useState(false);

	async function save(patch: { title?: string; pinned?: boolean; color?: SessionColor | null }, close = false) {
		setBusy(true);
		try {
			await setSessionMeta(s.key, patch);
			if (close) onClose();
		} catch (e) {
			toast((e as Error).message, "error");
		}
		setBusy(false);
	}

	return (
		<Sheet title="Session" onClose={onClose}>
			<div className="flex flex-col gap-4">
				{actions.length > 0 && (
					<div className="-mb-2 flex gap-2 sm:hidden">
						{actions.map((a) => (
							<Button key={a.label} small onClick={a.onClick} className="flex-1">
								{a.icon}
								{a.label}
							</Button>
						))}
					</div>
				)}
				<form
					className="flex flex-col gap-1.5"
					onSubmit={(e) => {
						e.preventDefault();
						void save({ title }, true);
					}}
				>
					<label htmlFor="session-name" className="text-[13px] font-medium text-muted">
						Name
					</label>
					<div className="flex gap-2">
						<input id="session-name" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Automatic from the first message" className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-[16px] outline-none focus:border-brand" />
						<Button kind="primary" type="submit" disabled={busy || title.trim() === s.title}>
							Save
						</Button>
					</div>
					<p className="text-[13px] text-muted">Leave it empty to name the session after its first message again.</p>
				</form>

				<div className="flex flex-wrap gap-2">
					<Button small onClick={() => void save({ pinned: !s.pinned })} disabled={busy}>
						<Pin size={16} />
						{s.pinned ? "Unpin" : "Pin to the top"}
					</Button>
					{rowActions}
				</div>
				{extra}

				<fieldset className="flex flex-col gap-2">
					<legend className="mb-1.5 text-[13px] font-medium text-muted">Color</legend>
					<div className="flex flex-wrap items-center gap-1.5">
						<button
							type="button"
							aria-pressed={!s.color}
							onClick={() => void save({ color: null })}
							className={`inline-flex min-h-9 items-center rounded-full border px-3 text-[14px] ${!s.color ? "border-brand text-fg" : "border-line text-muted hover:text-fg"}`}
						>
							None
						</button>
						{SESSION_COLORS.map((c) => (
							<button
								key={c}
								type="button"
								aria-pressed={s.color === c}
								aria-label={COLOR_NAME[c]}
								title={COLOR_NAME[c]}
								onClick={() => void save({ color: c })}
								className={`flex h-9 w-9 items-center justify-center rounded-full ring-offset-2 ring-offset-surface ${s.color === c ? "ring-2 ring-fg" : ""}`}
								style={{ background: colorVar(c) }}
							>
								{s.color === c && <Check size={16} className="text-white" />}
							</button>
						))}
					</div>
				</fieldset>

				{s.kind === "deck" || s.source === "pi" ? (
					<div className="border-t border-line pt-4">
						<Button
							small
							kind="danger"
							disabled={busy}
							onClick={() => {
								setBusy(true);
								deleteSession(s.key).then(onClose, (e: Error) => (toast(e.message, "error"), setBusy(false)));
							}}
						>
							<Trash size={16} />
							Delete session
						</Button>
						<p className="mt-1.5 text-[13px] text-muted">It stays in the trash for 30 days; Undo brings it back.</p>
					</div>
				) : (
					<p className="border-t border-line pt-4 text-[13px] text-muted">This session belongs to {s.source}; delete it there.</p>
				)}
			</div>
		</Sheet>
	);
}
