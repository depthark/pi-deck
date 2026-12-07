import { useEffect, useState } from "react";
import type { IntegrationStatus } from "../../shared/protocol.ts";
import { loadStatus } from "../lib/actions.ts";
import { api } from "../lib/api.ts";
import { watchStatus } from "../lib/socket.ts";
import { toast, useStore } from "../lib/store.ts";
import { Chevron, Play } from "./Icons.tsx";
import { Button, Empty, Row, Section, Sheet } from "./ui.tsx";
import { UsageSection } from "./Usage.tsx";

function Bar({ value, max, warn = 0.9 }: { value: number; max: number; warn?: number }) {
	const r = max ? value / max : 0;
	return (
		<div className="h-1.5 w-full overflow-hidden rounded-full bg-sunken" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
			<div className={`h-full rounded-full ${r > warn ? "bg-warn" : "bg-brand"}`} style={{ width: `${Math.min(100, r * 100)}%` }} />
		</div>
	);
}

function LlamaCard({ i }: { i: IntegrationStatus }) {
	const data = i.data as { router: boolean; models: { id: string; status: string }[] } | undefined;
	const [busy, setBusy] = useState<string>();
	const act = async (action: "load" | "unload", model: string) => {
		setBusy(model);
		try {
			await api.post(`/api/llama/${action}`, { model });
		} catch (e) {
			toast((e as Error).message, "error");
		} finally {
			setBusy(undefined);
		}
	};
	return (
		<Section title={i.name} footer={!i.ok ? i.detail : undefined}>
			{!i.ok ? (
				<Row label="Not running" />
			) : data?.models.length ? (
				data.models.map((m) => (
					<Row key={m.id} label={<span className="break-all font-mono text-[14px]">{m.id}</span>} detail={m.status}>
						{data.router &&
							(m.status === "loaded" ? (
								<Button disabled={busy === m.id} onClick={() => void act("unload", m.id)}>Unload</Button>
							) : m.status === "unloaded" ? (
								<Button disabled={busy === m.id} onClick={() => void act("load", m.id)}>Load</Button>
							) : null)}
					</Row>
				))
			) : (
				<Row label="Running" detail={i.detail} />
			)}
		</Section>
	);
}

function GpuCard({ i }: { i: IntegrationStatus }) {
	const gpus = (i.data as { gpus: { name: string; vramUsed: number; vramTotal: number; util: number; watts: number; temp: number }[] }).gpus;
	return (
		<Section title="GPU">
			{gpus.map((g, n) => (
				<div key={n} className="flex flex-col gap-2 px-4 py-3">
					<div className="flex items-baseline justify-between gap-2">
						<span className="font-medium">{g.name}</span>
						<span className="text-[13px] text-muted tabular-nums">{g.util}% · {Math.round(g.watts)} W · {Math.round(g.temp)} °C</span>
					</div>
					<Bar value={g.vramUsed} max={g.vramTotal} />
					<span className="text-[13px] text-muted tabular-nums">
						{(g.vramUsed / 1024).toFixed(1)} of {(g.vramTotal / 1024).toFixed(1)} GB VRAM
					</span>
				</div>
			))}
		</Section>
	);
}

function List({ title, items }: { title: string; items: { name: string; detail?: string }[] }) {
	const [open, setOpen] = useState(false);
	if (!items.length) return null;
	return (
		<Section>
			<button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center gap-2 px-4 text-left">
				<span className="flex-1 font-medium">{title}</span>
				<span className="text-muted tabular-nums">{items.length}</span>
				<Chevron size={16} className={`text-faint transition-transform ${open ? "" : "-rotate-90"}`} />
			</button>
			{open &&
				items.map((x) => (
					<Row key={x.name} label={<span className="font-mono text-[14px]">{x.name}</span>} detail={x.detail ? <span className="line-clamp-2">{x.detail}</span> : undefined} />
				))}
		</Section>
	);
}

export function Status() {
	const status = useStore((s) => s.status);
	const live = useStore((s) => s.integrations);
	const [error, setError] = useState<string>();
	const [action, setAction] = useState<{ id: string; label: string } | null>(null);
	const [result, setResult] = useState<{ code: number | null; output: string } | null>(null);
	const [running, setRunning] = useState(false);

	useEffect(() => {
		watchStatus(true);
		loadStatus().catch((e) => setError((e as Error).message));
		return () => watchStatus(false);
	}, []);

	if (error && !status) return <Empty title="Status is not available" action={<Button onClick={() => loadStatus().then(() => setError(undefined)).catch((e) => setError(e.message))}>Try again</Button>}>{error}</Empty>;
	if (!status) return <p className="p-6 text-muted">Loading status…</p>;

	const integrations = live.length ? live : status.integrations;
	const runAction = async (id: string) => {
		setRunning(true);
		try {
			setResult(await api.post(`/api/actions/${id}`));
		} catch (e) {
			setResult({ code: -1, output: (e as Error).message });
		} finally {
			setRunning(false);
		}
	};

	return (
		<div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pt-2 pb-8">
			<Section title="Agent">
				<Row label="pi" detail={status.pi.agentDir}>
					<span className="text-muted tabular-nums">{status.pi.version}</span>
				</Row>
				<Row label="Default model" detail={status.pi.defaultModel ?? "Not set"} />
				<Row label="pi-deck">
					<span className="text-muted tabular-nums">{status.version}</span>
				</Row>
			</Section>

			<UsageSection />

			{integrations.map((i) =>
				i.id === "llamacpp" ? (
					<LlamaCard key={i.id} i={i} />
				) : i.id === "gpu" && i.ok ? (
					<GpuCard key={i.id} i={i} />
				) : (
					<Section key={i.id} title={i.name}>
						<Row label={i.ok ? "Connected" : "Not reachable"} detail={i.detail} />
					</Section>
				),
			)}

			{status.actions.length > 0 && (
				<Section title="Actions" footer="Defined in config.json under actions.">
					{status.actions.map((a) => (
						<Row key={a.id} label={a.label}>
							<Button
								onClick={() => {
									setResult(null);
									if (a.confirm) setAction(a);
									else void runAction(a.id);
								}}
							>
								<Play size={16} /> Run
							</Button>
						</Row>
					))}
				</Section>
			)}

			<div className="flex flex-col gap-3">
				<List title="Models" items={status.pi.models.map((m) => ({ name: m.id, detail: m.provider }))} />
				<List title="Skills" items={status.pi.skills.map((s) => ({ name: s.name, detail: s.description }))} />
				<List title="Extensions" items={status.pi.extensions.map((e) => ({ name: e.name, detail: e.path }))} />
				<List title="MCP servers" items={status.pi.mcp.map((m) => ({ name: m.name, detail: m.detail }))} />
				<List title="Prompt templates" items={status.pi.prompts.map((p) => ({ name: p.name, detail: p.description }))} />
			</div>

			{status.pi.errors.length > 0 && (
				<Section title="Problems">
					{status.pi.errors.map((e) => (
						<Row key={e} label={<span className="text-bad">{e}</span>} />
					))}
				</Section>
			)}

			{(action || result) && (
				<Sheet
					title={action?.label ?? "Action"}
					onClose={() => {
						setAction(null);
						setResult(null);
					}}
				>
					{result ? (
						<div className="flex flex-col gap-3">
							<p className={result.code === 0 ? "text-ok" : "text-bad"}>{result.code === 0 ? "Finished." : `Failed (exit code ${result.code}).`}</p>
							{result.output && <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--code-bg)] p-3 font-mono text-[12.5px]">{result.output}</pre>}
						</div>
					) : (
						<div className="flex flex-col gap-4">
							<p className="text-muted">Run “{action!.label}” on the PC now?</p>
							<Button kind="primary" disabled={running} onClick={() => void runAction(action!.id)}>
								{running ? "Running…" : "Run"}
							</Button>
						</div>
					)}
				</Sheet>
			)}
		</div>
	);
}
