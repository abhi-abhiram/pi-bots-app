// The bots' repository: which bots it holds, and a person's changes to a memory, saved whole or not at all.
import assert from "node:assert/strict";
import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { forgetNote, listBots, readMemory, undoSave, writeNote } from "../folder.ts";
import { botsRepository } from "./bots-folder.ts";

let root: string;
beforeEach(async () => {
	root = await botsRepository();
});
afterEach(() => rm(root, { recursive: true, force: true }));

const names = async () => (await readMemory("pi")).notes.map(({ name }) => name);

it("finds the bots, Pi first, and nothing else in the folder", async () => {
	assert.deepEqual(
		(await listBots()).map(({ id, name, about }) => [id, name, about]),
		[
			["pi", "Pi", "the personal bot"],
			["work", "Work", "the work bot"],
		],
	);
});

it("reads the notes with their index lines, and only the memory's own saves", async () => {
	const { notes, saves } = await readMemory("pi");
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
	const path = join(root, "pi", "memory", "tea.md");
	await writeNote("pi", "tea.md", "Green tea.\n", "Black tea.\n");
	assert.equal((await readMemory("pi")).saves[0]?.what, "Edited by hand: tea.md");
	await assert.rejects(writeNote("pi", "tea.md", "Green tea.\n", "No tea.\n"), /changed/);
	await assert.rejects(writeNote("pi", "tea.md", "Black tea.\n", "x".repeat(9_000)), /not saved/);
	assert.equal(await readFile(path, "utf8"), "Black tea.\n");
});

it("forgets a note with its index line, and brings it back on undo", async () => {
	await forgetNote("pi", "tea.md");
	assert.deepEqual(await names(), ["running.md"]);
	assert.ok(!(await readMemory("pi")).index.includes("tea.md"));
	await undoSave("pi", (await readMemory("pi")).saves[0]!.commit);
	assert.deepEqual(await names(), ["running.md", "tea.md"]);
	await assert.rejects(forgetNote("pi", "AGENTS.md"), /no such/);
});

it("puts the memory back when its tool breaks", async () => {
	const tool = join(root, "bin", "memory");
	await writeFile(tool, "#!/bin/sh\necho broken >&2\nexit 2\n");
	await chmod(tool, 0o755);
	const read = (note: string) => readFile(join(root, "pi", "memory", note), "utf8");
	const index = await read("AGENTS.md");
	await assert.rejects(writeNote("pi", "tea.md", "Green tea.\n", "Black tea.\n"), /broken/);
	assert.equal(await read("tea.md"), "Green tea.\n");
	await assert.rejects(forgetNote("pi", "tea.md"), /broken/);
	assert.equal(await read("tea.md"), "Green tea.\n");
	assert.equal(await read("AGENTS.md"), index);
});

it("doesn't undo over what is not saved yet", async () => {
	const [last] = (await readMemory("pi")).saves;
	await writeFile(join(root, "pi", "memory", "tea.md"), "Being written.\n");
	await assert.rejects(undoSave("pi", last!.commit), /not undone/);
	assert.equal(await readFile(join(root, "pi", "memory", "tea.md"), "utf8"), "Being written.\n");
});
