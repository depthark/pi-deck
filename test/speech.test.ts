import assert from "node:assert/strict";
import { test } from "node:test";
import { isEcho, speakable, takeSpeech } from "../src/shared/speech.ts";

test("markdown, links, tables and emoji are not read aloud", () => {
	assert.equal(speakable("## Hotovo ✅"), "Hotovo");
	assert.equal(speakable("- **Tri** súbory v `src`"), "Tri súbory v src");
	assert.equal(speakable("Pozri [návod](https://x.y/z) alebo https://a.b/c."), "Pozri návod alebo");
	assert.equal(speakable("| a | b |"), "");
	assert.equal(speakable("---"), "");
});

test("sentences come out as soon as the next one starts", () => {
	const text = "Dobrý deň. Ako sa máš? Ja ";
	const a = takeSpeech(text, 0, false);
	assert.deepEqual(a.parts, ["Dobrý deň.", "Ako sa máš?"]);
	const b = takeSpeech(`${text}dobre.`, a.next, false);
	assert.deepEqual(b.parts, []);
	assert.deepEqual(takeSpeech(`${text}dobre.`, b.next, true).parts, ["Ja dobre."]);
});

test("dates and abbreviations do not end a sentence", () => {
	assert.deepEqual(takeSpeech("Je 24. decembra, napr. ráno. Koniec.", 0, true).parts, ["Je 24. decembra, napr. ráno.", "Koniec."]);
});

test("a code block is skipped, also while it is still streaming", () => {
	const open = "Tu je kód:\n```js\nfoo(). Bar\n";
	const a = takeSpeech(open, 0, false);
	assert.deepEqual(a.parts, ["Tu je kód:"]);
	assert.deepEqual(takeSpeech(`${open}\`\`\`\nHotovo.`, a.next, true).parts, ["Hotovo."]);
	assert.deepEqual(takeSpeech(open, a.next, true).parts, []);
});

test("streaming character by character says the same as the whole text", () => {
	const text = "Prvá veta. Druhá!\n\n```\nx. Y\n```\n- bod jeden\n- bod dva\nKoniec 3. mája.";
	const parts: string[] = [];
	let at = 0;
	for (let i = 1; i <= text.length; i++) {
		const r = takeSpeech(text.slice(0, i), at, i === text.length);
		parts.push(...r.parts);
		at = r.next;
	}
	assert.deepEqual(parts, takeSpeech(text, 0, true).parts);
});

test("long sentences are cut after a comma, and nothing is lost", () => {
	const long = "Toto je naozaj dlhá veta, ktorá pokračuje ďalej a ďalej, lebo rozprávač nevie prestať, a tak pridáva ďalšie a ďalšie slová, až kým konečne neskončí.";
	const { parts } = takeSpeech(long, 0, true);
	assert.ok(parts.length > 1 && parts.every((p) => p.length <= 140));
	assert.equal(parts.join(" "), long);
	assert.equal(takeSpeech("a".repeat(300), 0, true).parts.join(""), "a".repeat(300));
});

test("its own voice is recognized as an echo, a person is not", () => {
	assert.equal(isEcho("grafická karta má 45 stupňov", "Grafická karta má 45 stupňov a beží."), true);
	assert.equal(isEcho("stačí, povedz mi radšej počasie", "Grafická karta má 45 stupňov a beží."), false);
	assert.equal(isEcho("áno", "Áno, jasné."), false);
});
