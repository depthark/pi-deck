// Small shared controls. Hit areas are at least 44 px on touch screens.
import { createPortal } from "react-dom";
import { Component, type ReactNode, useEffect, useRef } from "react";
import { Close } from "./Icons.tsx";

export function IconButton({ label, onClick, children, active, disabled, className = "" }: { label: string; onClick?: () => void; children: ReactNode; active?: boolean; disabled?: boolean; className?: string }) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			onClick={onClick}
			disabled={disabled}
			className={`inline-flex items-center justify-center min-w-11 min-h-11 md:min-w-9 md:min-h-9 rounded-full transition-colors ${active ? "text-brand bg-brand-soft" : "text-muted hover:text-fg hover:bg-sunken"} ${className}`}
		>
			{children}
		</button>
	);
}

export function Button({ children, onClick, kind = "secondary", disabled, type = "button", small, className = "" }: { children: ReactNode; onClick?: () => void; kind?: "primary" | "secondary" | "danger" | "plain"; disabled?: boolean; type?: "button" | "submit"; small?: boolean; className?: string }) {
	const look =
		kind === "primary"
			? "bg-brand text-brand-fg hover:opacity-90"
			: kind === "danger"
				? "bg-bad-soft text-bad hover:opacity-90"
				: kind === "plain"
					? "text-brand hover:bg-brand-soft"
					: "bg-sunken text-fg hover:bg-line";
	return (
		<button type={type} onClick={onClick} disabled={disabled} className={`inline-flex items-center justify-center rounded-full font-medium transition ${small ? "min-h-9 gap-1.5 px-3 text-[14px] md:min-h-8" : "min-h-11 gap-2 px-4 text-[15px] md:min-h-9"} ${look} ${className}`}>
			{children}
		</button>
	);
}

export function Toggle({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; id: string }) {
	return (
		<button
			id={id}
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			onClick={() => onChange(!checked)}
			className={`relative inline-flex h-[31px] w-[51px] flex-none items-center rounded-full transition-colors ${checked ? "bg-ok" : "bg-line"}`}
		>
			<span className={`absolute left-[2px] h-[27px] w-[27px] rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5" : ""}`} />
		</button>
	);
}

/** Keeps one screen's crash to that screen: the rest of the app (tabs, list) stays usable.
 *  `resetKey` clears the error when the user moves to another screen. */
export class Boundary extends Component<{ resetKey: string; children: ReactNode }, { error?: Error; key?: string }> {
	state: { error?: Error; key?: string } = {};
	static getDerivedStateFromError(error: Error) {
		return { error };
	}
	static getDerivedStateFromProps(p: { resetKey: string }, s: { error?: Error; key?: string }) {
		return s.key === p.resetKey ? null : { error: undefined, key: p.resetKey };
	}
	componentDidCatch(error: Error) {
		console.error("[pi-deck] screen failed:", error);
	}
	render() {
		if (!this.state.error) return this.props.children;
		return (
			<div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
				<p className="font-semibold">This screen hit an error.</p>
				<p className="max-w-sm text-[14px] text-muted">{this.state.error.message}. If pi-deck was just updated, reloading picks up the new version.</p>
				<Button onClick={() => location.reload()}>Reload</Button>
			</div>
		);
	}
}

/** Bottom sheet on phones, centered panel on wide screens. Escape and the backdrop close it. */
export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const prev = document.activeElement as HTMLElement | null;
		ref.current?.querySelector<HTMLElement>("input, textarea, select, button:not([aria-label='Close'])")?.focus();
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
		addEventListener("keydown", onKey);
		return () => {
			removeEventListener("keydown", onKey);
			prev?.focus();
		};
	}, [onClose]);
	// Through a portal: a transformed or filtered ancestor would otherwise become the containing
	// block of this fixed overlay and clip it.
	return createPortal(
		<div className="backdrop-in fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/40" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
			<div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`sheet-in w-full ${wide ? "md:max-w-2xl" : "md:max-w-md"} max-h-[88dvh] overflow-y-auto rounded-t-[20px] md:rounded-[20px] bg-surface shadow-[var(--shadow)] safe-bottom`}>
				<div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-surface px-5 pt-4 pb-2">
					<h2 className="text-[17px] font-semibold">{title}</h2>
					<IconButton label="Close" onClick={onClose}>
						<Close />
					</IconButton>
				</div>
				<div className="px-5 pb-5">{children}</div>
			</div>
		</div>,
		document.body,
	);
}

export function Section({ title, children, footer }: { title?: string; children: ReactNode; footer?: ReactNode }) {
	return (
		<section className="flex flex-col gap-1.5">
			{title && <h3 className="px-4 text-[13px] font-medium text-muted">{title}</h3>}
			<div className="rounded-[var(--radius)] bg-surface divide-y divide-line overflow-hidden">{children}</div>
			{footer && <p className="px-4 text-[13px] text-muted">{footer}</p>}
		</section>
	);
}

export function Row({ label, detail, children, htmlFor }: { label: ReactNode; detail?: ReactNode; children?: ReactNode; htmlFor?: string }) {
	return (
		<div className="flex min-h-12 items-center gap-3 px-4 py-2.5">
			<div className="min-w-0 flex-1">
				{htmlFor ? (
					<label htmlFor={htmlFor} className="block">
						{label}
					</label>
				) : (
					<div>{label}</div>
				)}
				{detail && <div className="text-[13px] text-muted break-words">{detail}</div>}
			</div>
			{children}
		</div>
	);
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
	return (
		<div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
			<p className="text-[17px] font-semibold">{title}</p>
			{children && <p className="max-w-[36ch] text-muted">{children}</p>}
			{action && <div className="mt-2">{action}</div>}
		</div>
	);
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
	return (
		<div role="radiogroup" aria-label={label} className="flex rounded-lg bg-sunken p-0.5">
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					role="radio"
					aria-checked={value === o.value}
					onClick={() => onChange(o.value)}
					className={`min-h-9 rounded-md px-3 text-[14px] ${value === o.value ? "bg-surface font-medium shadow-sm" : "text-muted"}`}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}
