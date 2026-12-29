// The bots' repository: making a bot's folder, and a person's changes to a memory, saved whole or not at all.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { promisify } from "node:util";
import { forgetNote, makeFolder, readMemory, undoSave, writeNote } from "../folder.ts";
import { botsRepository } from "./bots-folder.ts";

let root: string;
beforeEach(async () => {
	root = await botsRepository();
});
afterEach(() => rm(root, { recursive: true, force: true }));

const names = async () => (await readMemory("sam")).notes.map(({ name }) => name);

it("makes a bot's folder with nothing to undo yet, and takes one that is there with its memory", async () => {
	const folder = await makeFolder("melina", "Melina");
	assert.equal(folder, join(root, "melina", "memory"));
	assert.match(await readFile(join(folder, "..", "AGENTS.md"), "utf8"), /^# Melina\n/);
	assert.deepEqual(await readMemory("melina"), { index: "# Melina's memory\n\n## Index\n", notes: [], saves: [] });
	await makeFolder("sam", "Sam");
	assert.deepEqual(await names(), ["running.md", "tea.md"]);
});

it("reads the notes with their index lines, and only the memory's own saves", async () => {
	const { notes, saves } = await readMemory("sam");
	assert.deepEqual(
		notes.map(({ name, about }) => [name, about]),
		[
			["running.md", "days and shoes"],
			["tea.md", "tea"],
		],
	);
	assert.deepEqual(
		saves.map(({ what }) => what),
		["Runs moved to Sunday", "Running and tea"],
	);
	await assert.rejects(readMemory("nobody"), /no such bot/);
});

it("saves an edit, refuses one over the bot's own, and puts back one the check refuses", async () => {
	const path = join(root, "sam", "memory", "tea.md");
	await writeNote("sam", "tea.md", "Green tea.\n", "Black tea.\n");
	assert.equal((await readMemory("sam")).saves[0]?.what, "Edited by hand: tea.md");
	await assert.rejects(writeNote("sam", "tea.md", "Green tea.\n", "No tea.\n"), /changed/);
	await assert.rejects(writeNote("sam", "tea.md", "Black tea.\n", "x".repeat(9_000)), /not saved/);
	assert.equal(await readFile(path, "utf8"), "Black tea.\n");
});

it("forgets a note with its index line, and brings it back on undo", async () => {
	await forgetNote("sam", "tea.md");
	assert.deepEqual(await names(), ["running.md"]);
	assert.ok(!(await readMemory("sam")).index.includes("tea.md"));
	await undoSave("sam", (await readMemory("sam")).saves[0]!.commit);
	assert.deepEqual(await names(), ["running.md", "tea.md"]);
	await assert.rejects(forgetNote("sam", "AGENTS.md"), /no such/);
});

it("puts the memory back when its tool breaks", async () => {
	const tool = join(root, "bin", "memory");
	await writeFile(tool, "#!/bin/sh\necho broken >&2\nexit 2\n");
	await chmod(tool, 0o755);
	const read = (note: string) => readFile(join(root, "sam", "memory", note), "utf8");
	const index = await read("AGENTS.md");
	await assert.rejects(writeNote("sam", "tea.md", "Green tea.\n", "Black tea.\n"), /broken/);
	assert.equal(await read("tea.md"), "Green tea.\n");
	await assert.rejects(forgetNote("sam", "tea.md"), /broken/);
	assert.equal(await read("tea.md"), "Green tea.\n");
	assert.equal(await read("AGENTS.md"), index);
});

it("doesn't undo over what is not saved yet", async () => {
	const [last] = (await readMemory("sam")).saves;
	await writeFile(join(root, "sam", "memory", "tea.md"), "Being written.\n");
	await assert.rejects(undoSave("sam", last!.commit), /not undone/);
	assert.equal(await readFile(join(root, "sam", "memory", "tea.md"), "utf8"), "Being written.\n");
});

it("keeps both threads' notes when they save at once, though in one save", async () => {
	const memory = join(root, "sam", "memory");
	const save = (note: string) =>
		promisify(execFile)(join(root, "bin", "memory"), ["save", note], { cwd: memory }).then(({ stdout }) => stdout);
	for (let round = 0; round < 10; round++) {
		await Promise.all(["tea", "running"].map((note) => writeFile(join(memory, `${note}.md`), `${note} ${round}\n`)));
		const said = (await Promise.all(["tea", "running"].map(save))).sort();
		assert.match(said[0]!, /^nothing to save/);
		assert.match(said[1]!, /^saved /);
	}
	const { stdout } = await promisify(execFile)("git", ["show", "HEAD", "--format="], { cwd: memory });
	assert.match(stdout, /\+tea 9/);
	assert.match(stdout, /\+running 9/);
});
