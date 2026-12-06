// Markdown to sanitized HTML. Model output is untrusted: DOMPurify strips scripts, handlers and
// unsafe URLs. Code highlighting loads only when a code block first appears.
import DOMPurify from "dompurify";
import { marked } from "marked";

marked.setOptions({ gfm: true, breaks: true });

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
	if (node.tagName === "A") {
		node.setAttribute("target", "_blank");
		node.setAttribute("rel", "noopener noreferrer nofollow");
	}
	// Remote images could track the reader or leak that a message was read.
	if (node.tagName === "IMG") {
		const src = node.getAttribute("src") ?? "";
		if (!src.startsWith("/api/img/") && !src.startsWith("data:image/")) node.removeAttribute("src");
	}
});

const cache = new Map<string, string>();

export function renderMarkdown(text: string): string {
	const hit = cache.get(text);
	if (hit !== undefined) return hit;
	const html = DOMPurify.sanitize(marked.parse(text, { async: false }) as string, { USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form", "input", "button", "iframe"] });
	if (cache.size > 400) cache.delete(cache.keys().next().value!);
	cache.set(text, html);
	return html;
}

let hljs: Promise<typeof import("highlight.js").default> | undefined;

export function highlightIn(root: HTMLElement): void {
	const blocks = root.querySelectorAll<HTMLElement>("pre code:not([data-hl])");
	if (!blocks.length) return;
	hljs ??= import("highlight.js/lib/common").then((m) => m.default);
	void hljs.then((h) => {
		for (const b of blocks) {
			if (b.dataset.hl || b.textContent!.length > 60_000) continue;
			b.dataset.hl = "1";
			h.highlightElement(b);
		}
	});
}
