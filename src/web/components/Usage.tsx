// Usage across all pi sessions: headline totals, tokens per day (one series, hover for the day),
// and tables per model and per project that double as the chart's table view.
import { useEffect, useState } from "react";
import type { UsageReport, UsageTotals } from "../../shared/protocol.ts";
import { api } from "../lib/api.ts";
import { cost, tokens } from "../lib/format.ts";

const RANGES = [7, 30, 90] as const;
const wh = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(2)} kWh` : `${n < 10 ? n.toFixed(2) : Math.round(n)} Wh`);
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
	return (
		<div className="flex min-w-0 flex-col gap-0.5 rounded-[var(--radius)] bg-surface px-4 py-3">
			<span className="text-[13px] text-muted">{label}</span>
			<span className="truncate text-[22px] font-semibold tabular-nums">{value}</span>
			{note && <span className="truncate text-[12px] text-faint">{note}</span>}
		</div>
	);
}

function DayBars({ days }: { days: UsageReport["days"] }) {
	const [hover, setHover] = useState<number | null>(null);
	const max = Math.max(1, ...days.map((d) => d.input + d.output));
	const shown = hover !== null ? days[hover]! : undefined;
	return (
		<div className="flex flex-col gap-2 rounded-[var(--radius)] bg-surface px-4 py-3">
			<div className="flex items-baseline justify-between gap-2">
				<h4 className="text-[14px] font-medium">Tokens per day</h4>
				{/* The readout takes the place of a floating tooltip: no overlap on phones. */}
				<span className="truncate text-[13px] text-muted tabular-nums" aria-live="polite">
					{shown ? `${shortDay(shown.day)}: ${tokens(shown.input)} in · ${tokens(shown.output)} out${shown.wh ? ` · ${wh(shown.wh)}` : ""}` : `Peak ${tokens(max)}`}
				</span>
			</div>
			<div className="flex h-28 items-end gap-[2px]" onMouseLeave={() => setHover(null)} role="img" aria-label={`Tokens per day, the last ${days.length} days. The table below lists them per model.`}>
				{days.map((d, i) => {
					const v = d.input + d.output;
					return (
						// The whole column is the hit target, taller than the bar.
						<div key={d.day} className="flex h-full min-w-0 flex-1 items-end" onMouseEnter={() => setHover(i)} onClick={() => setHover(hover === i ? null : i)}>
							<div className={`w-full rounded-t-[4px] ${v ? "bg-brand" : ""} ${hover !== null && hover !== i ? "opacity-50" : ""}`} style={{ height: v ? `${Math.max(3, (v / max) * 100)}%` : 0 }} />
						</div>
					);
				})}
			</div>
			<div className="h-px bg-line" />
			<div className="flex justify-between text-[12px] text-faint tabular-nums">
				<span>{shortDay(days[0]!.day)}</span>
				<span>Today</span>
			</div>
		</div>
	);
}

/** Per model or project; also the table view of the chart. */
function Table({ title, rows, energy }: { title: string; rows: (UsageTotals & { name: string; hint?: string })[]; energy?: boolean }) {
	if (!rows.length) return null;
	return (
		<div className="overflow-x-auto rounded-[var(--radius)] bg-surface">
			<table className="w-full text-[14px] tabular-nums">
				<caption className="sr-only">Usage per {title.toLowerCase()}</caption>
				<thead className="text-left text-[12px] text-muted">
					<tr>
						<th className="px-4 py-2 font-medium">{title}</th>
						<th className="px-2 py-2 text-right font-medium">In</th>
						<th className="px-2 py-2 text-right font-medium">Out</th>
						<th className={`${energy ? "px-2" : "px-4"} py-2 text-right font-medium`}>Cost</th>
						{energy && <th className="px-4 py-2 text-right font-medium">Energy</th>}
					</tr>
				</thead>
				<tbody className="divide-y divide-line">
					{rows.map((m) => (
						<tr key={m.hint ?? m.name}>
							<td className="max-w-48 truncate px-4 py-2 font-mono text-[13px]" title={m.hint ?? m.name}>
								{m.name}
							</td>
							<td className="px-2 py-2 text-right">{tokens(m.input)}</td>
							<td className="px-2 py-2 text-right">{tokens(m.output)}</td>
							<td className={`${energy ? "px-2" : "px-4"} py-2 text-right`}>{m.cost ? cost(m.cost) : "–"}</td>
							{energy && <td className="px-4 py-2 text-right">{m.wh ? wh(m.wh) : "–"}</td>}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

export function UsageSection() {
	const [range, setRange] = useState<(typeof RANGES)[number]>(30);
	const [r, setR] = useState<UsageReport | null>(null);
	const [error, setError] = useState<string>();
	useEffect(() => {
		let stale = false;
		setError(undefined);
		api.get<UsageReport>(`/api/usage?days=${range}`).then((x) => !stale && setR(x), (e) => !stale && setError((e as Error).message));
		return () => {
			stale = true;
		};
	}, [range]);

	return (
		<section className="flex flex-col gap-2" aria-labelledby="usage-title">
			<div className="flex items-center justify-between gap-2 px-4">
				<h3 id="usage-title" className="text-[13px] font-medium text-muted">
					Usage, all pi sessions
				</h3>
				<div role="group" aria-label="Range" className="flex rounded-full bg-sunken p-0.5">
					{RANGES.map((d) => (
						<button key={d} type="button" aria-pressed={range === d} onClick={() => setRange(d)} className={`min-h-8 rounded-full px-3 text-[13px] tabular-nums ${range === d ? "bg-surface font-medium shadow-sm" : "text-muted"}`}>
							{d} d
						</button>
					))}
				</div>
			</div>
			{error ? (
				<p className="px-4 text-bad">{error}</p>
			) : !r ? (
				<p className="px-4 text-muted">Reading the session files…</p>
			) : (
				<>
					<div className="grid grid-cols-2 gap-2 md:grid-cols-4">
						<Tile label="Tokens" value={tokens(r.totals.input + r.totals.output)} note={`${tokens(r.totals.input)} in · ${tokens(r.totals.output)} out`} />
						<Tile label="Cost" value={cost(r.totals.cost) || "$0"} note="as pi reports it" />
						<Tile label="Energy" value={r.totals.wh ? wh(r.totals.wh) : "–"} note={r.totals.wh ? "answers run in pi-deck" : "needs WattLlama"} />
						<Tile label="Sessions" value={String(r.sessions)} note={`${r.totals.messages} answers`} />
					</div>
					<DayBars days={r.days} />
					<Table title="Model" rows={r.models.map((m) => ({ ...m, name: m.model }))} energy />
					<Table title="Project" rows={(r.projects ?? []).map((p) => ({ ...p, name: p.project, hint: p.dir }))} />
				</>
			)}
		</section>
	);
}
