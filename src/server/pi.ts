// Access to the user's pi installation through the SDK: models, resources and the built-in
// extensions the pi CLI loads (llama.cpp, codemode, tool search, MCP), so a pi-deck session
// behaves like `pi` in a terminal.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
	createCodemodeExtension,
	createMcpExtension,
	createToolSearchExtension,
	DefaultResourceLoader,
	getAgentDir,
	ModelRuntime,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";

// The package exports only an "import" condition, so require.resolve cannot find it.
const sdkMain = () => fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));

let runtime: Promise<ModelRuntime> | undefined;
export function modelRuntime(): Promise<ModelRuntime> {
	runtime ??= ModelRuntime.create();
	return runtime;
}

export const agentDir = () => getAgentDir();

export function piVersion(): string {
	try {
		const pkg = path.join(path.dirname(sdkMain()), "..", "package.json");
		return JSON.parse(fs.readFileSync(pkg, "utf8")).version as string;
	} catch {
		return "unknown";
	}
}

let builtins: Promise<any[]> | undefined;
/**
 * The CLI's built-in extensions. They are not part of the package's public exports, so they
 * are loaded by path; if that ever breaks, the public factories cover all but llama.cpp.
 */
export function builtInExtensions(): Promise<any[]> {
	builtins ??= (async () => {
		try {
			const file = path.join(path.dirname(sdkMain()), "extensions", "index.js");
			const mod = await import(pathToFileURL(file).href);
			if (Array.isArray(mod.builtInExtensions)) return mod.builtInExtensions;
		} catch (e) {
			console.warn("[pi] built-in extensions not found by path, using public factories:", (e as Error).message);
		}
		return [createCodemodeExtension({ mode: "on" }), createToolSearchExtension(), createMcpExtension()];
	})();
	return builtins;
}

export async function resourceLoader(cwd: string, extra: any[] = []): Promise<DefaultResourceLoader> {
	const loader = new DefaultResourceLoader({
		cwd,
		agentDir: getAgentDir(),
		extensionFactories: [...(await builtInExtensions()), ...extra],
	});
	await loader.reload();
	return loader;
}

export function settingsFor(cwd: string): SettingsManager {
	return SettingsManager.create(cwd);
}

/** Read-only overview for the status panel, computed for the default workspace. */
export async function piOverview(cwd: string) {
	const errors: string[] = [];
	const rt = await modelRuntime();
	let available: Set<string> = new Set();
	try {
		available = new Set((await rt.getAvailable()).map((m) => `${m.provider}/${m.id}`));
	} catch (e) {
		errors.push(`models: ${(e as Error).message}`);
	}
	// Only models with credentials: the full catalogue has hundreds the user cannot use.
	const models = rt
		.getModels()
		.filter((m) => available.has(`${m.provider}/${m.id}`))
		.map((m) => ({ provider: m.provider, id: m.id, name: m.name ?? m.id, available: true }));

	let skills: { name: string; description: string; path: string }[] = [];
	let extensions: { name: string; path: string }[] = [];
	let prompts: { name: string; description: string }[] = [];
	try {
		const loader = await resourceLoader(cwd);
		skills = loader.getSkills().skills.map((s) => ({ name: s.name, description: s.description, path: s.filePath }));
		prompts = loader.getPrompts().prompts.map((p) => ({ name: p.name, description: p.description }));
		const ext = loader.getExtensions();
		extensions = ext.extensions.filter((e) => !e.hidden).map((e) => ({ name: path.basename(e.path).replace(/\.(m?[jt]s)$/, ""), path: e.path }));
		for (const err of ext.errors) errors.push(`${err.path}: ${err.error}`);
	} catch (e) {
		errors.push(`resources: ${(e as Error).message}`);
	}

	const mcp: { name: string; detail: string }[] = [];
	for (const file of [path.join(getAgentDir(), "mcp.json"), path.join(cwd, ".pi", "mcp.json")]) {
		try {
			const servers = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers ?? {};
			for (const [name, s] of Object.entries<any>(servers)) mcp.push({ name, detail: s.url ? new URL(s.url).host : String(s.command ?? "") });
		} catch {
			/* no MCP config is normal */
		}
	}

	let defaultModel: string | undefined;
	try {
		const s = settingsFor(cwd);
		const id = s.getDefaultModel();
		const provider = s.getDefaultProvider();
		defaultModel = id ? (provider ? `${provider}/${id}` : id) : undefined;
	} catch {
		/* settings unreadable: leave empty */
	}

	return { version: piVersion(), agentDir: getAgentDir(), defaultModel, models, skills, extensions, prompts, mcp, errors };
}
