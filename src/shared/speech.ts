// Text on its way to a voice: sentences cut from an answer while it streams, without the parts
// nobody wants read aloud (code, tables, addresses, markdown).

const FENCE = "```";

/** Markdown to words. Empty when there is nothing to say. */
export function speakable(text: string): string {
	const t = text
		.replace(/^\s*\|.*$/gm, " ")
		.replace(/^\s*[-=*_]{3,}\s*$/gm, " ")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/<?https?:\/\/\S+>?/g, " ")
		.replace(/^\s*(?:[-*+]|#{1,6}|>)\s+/gm, "")
		.replace(/[*_~`#|<>]+/g, " ")
		.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, " ")
		.replace(/\s+/g, " ")
		.replace(/\s+([.,!?;:…])/g, "$1")
		.trim();
	return /[\p{L}\p{N}]/u.test(t) ? t : "";
}

/** Where the sentence that starts at `from` ends, or -1 while that is not known yet. */
function sentenceEnd(text: string, from: number): number {
	const re = /\n+|[.!?…]+["'”“)\]]*\s+(?=\S)/g;
	re.lastIndex = from;
	for (let m = re.exec(text); m; m = re.exec(text)) {
		const end = m.index + m[0].length;
		// "24. decembra", "napr. takto": a period before a lowercase word ends nothing.
		if (m[0].startsWith(".") && !m[0].includes("\n") && /\p{Ll}/u.test(text[end] ?? "")) continue;
		return end;
	}
	return -1;
}

const LONG = 140;

/** A long sentence in pieces, cut after a comma or at a space, so its start can be heard sooner. */
function pieces(s: string): string[] {
	const out: string[] = [];
	while (s.length > LONG) {
		const head = s.slice(0, LONG);
		const comma = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(": "));
		const cut = comma > 40 ? comma + 1 : head.lastIndexOf(" ");
		if (cut <= 0) {
			out.push(head);
			s = s.slice(LONG);
			continue;
		}
		out.push(s.slice(0, cut));
		s = s.slice(cut + 1);
	}
	if (s) out.push(s);
	return out;
}

/** Whole sentences of `text` after `from`, ready to be spoken; `next` is where to go on later.
 *  Code blocks are skipped. With `done` the unfinished rest counts as a sentence too. */
export function takeSpeech(text: string, from: number, done: boolean): { parts: string[]; next: number } {
	const parts: string[] = [];
	let at = from;
	const say = (s: string) => {
		const t = speakable(s);
		if (t) parts.push(...pieces(t));
	};
	while (at < text.length) {
		const fence = text.indexOf(FENCE, at);
		if (fence === at) {
			const close = text.indexOf(FENCE, at + 3);
			if (close < 0) return { parts, next: done ? text.length : at };
			at = close + 3;
			continue;
		}
		const end = sentenceEnd(text, at);
		if (fence >= 0 && (end < 0 || fence < end)) {
			say(text.slice(at, fence));
			at = fence;
		} else if (end >= 0) {
			say(text.slice(at, end));
			at = end;
		} else {
			if (!done) break;
			say(text.slice(at));
			at = text.length;
		}
	}
	return { parts, next: at };
}

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether what the microphone heard is the app's own voice from the loudspeaker. */
export function isEcho(heard: string, spoken: string): boolean {
	const h = words(heard);
	if (h.length < 3) return false;
	const s = new Set(words(spoken));
	return h.filter((w) => s.has(w)).length / h.length >= 0.75;
}
