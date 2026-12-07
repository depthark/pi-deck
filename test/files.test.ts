// Files: paths stay inside the session folder (.., absolute, symlinks), search ranking, reading
// text / images / binaries, saving with a conflict check.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-deck-files-"));
process.env.PI_DECK_HOME = path.join(tmp, "home");
const files = await import("../src/server/files.ts");

const root = path.join(tmp, "proj");
fs.mkdirSync(path.join(root, "src", "lib"), { recursive: true });
fs.writeFileSync(path.join(root, "src", "app.ts"), "export const a = 1;\n");
fs.writeFileSync(path.join(root, "src", "lib", "apple.ts"), "x\n");
fs.writeFileSync(path.join(root, "README.md"), "# Hi\n");
fs.writeFileSync(path.join(root, "logo.png"), Buffer.from("89504e470d0a1a0a", "hex"));
fs.writeFileSync(path.join(root, "blob.bin"), Buffer.from([1, 0, 2, 0]));
fs.writeFileSync(path.join(tmp, "secret.txt"), "outside\n");

test("paths cannot leave the session folder", () => {
	assert.throws(() => files.inside(root, "../secret.txt"), /outside the session folder/);
	assert.throws(() => files.inside(root, "src/../../secret.txt"), /outside/);
	assert.equal(files.inside(root, "/src/app.ts"), path.join(fs.realpathSync.native(root), "src", "app.ts"), "a leading slash is relative");
	// A folder link (a junction needs no special rights on Windows) must not lead out, also when
	// writing a new file into new folders behind it.
	fs.symlinkSync(tmp, path.join(root, "linkdir"), "junction");
	assert.throws(() => files.listDir(root, "linkdir"), /outside/);
	assert.throws(() => files.writeFile(root, "linkdir/new/deep.txt", "x"), /outside/, "no new folders through a link");
	assert.equal(fs.existsSync(path.join(tmp, "new")), false);
	fs.rmSync(path.join(root, "linkdir"));
	try {
		fs.symlinkSync(path.join(tmp, "secret.txt"), path.join(root, "link.txt"));
	} catch {
		return; // no file symlink rights (Windows without developer mode)
	}
	assert.throws(() => files.readFile(root, "link.txt"), /outside/);
	fs.rmSync(path.join(root, "link.txt"));
});

test("search ranks name prefix, then name, then path, then letters in order", async () => {
	const all = await files.projectFiles(root);
	assert.ok(all.includes("src/app.ts"));
	assert.deepEqual(files.search(["src/lib/apple.ts", "src/app.ts", "docs/map-app.md", "a/p/p.txt"], "app").slice(0, 3), ["src/app.ts", "src/lib/apple.ts", "docs/map-app.md"]);
	assert.deepEqual(files.search(["src/app.ts", "readme.md"], "sapts"), ["src/app.ts"], "fuzzy");
	assert.equal(files.search(all, "").length > 0, true);
});

test("listing, reading and saving with a conflict check", async () => {
	const entries = files.listDir(root, "");
	assert.deepEqual(entries[0], { name: "src", dir: true, size: undefined }, "folders first");
	const md = files.readFile(root, "README.md");
	assert.equal(md.kind, "text");
	assert.equal(files.readFile(root, "logo.png").kind, "image");
	assert.equal(files.readFile(root, "blob.bin").kind, "binary");
	assert.throws(() => files.readFile(root, "nope.txt"), /does not exist/);

	const mtime = md.kind === "text" ? md.mtime : 0;
	const saved = files.writeFile(root, "README.md", "# Hello\n", mtime);
	assert.equal(fs.readFileSync(path.join(root, "README.md"), "utf8"), "# Hello\n");
	await new Promise((r) => setTimeout(r, 20));
	fs.writeFileSync(path.join(root, "README.md"), "# Agent was here\n");
	assert.throws(() => files.writeFile(root, "README.md", "# Mine\n", saved.mtime), /changed since you opened it/);
	files.writeFile(root, "notes/new.md", "new\n");
	assert.ok(fs.existsSync(path.join(root, "notes", "new.md")), "a new file in a new folder");
	assert.throws(() => files.writeFile(root, "../escape.txt", "x"), /outside/);
});
