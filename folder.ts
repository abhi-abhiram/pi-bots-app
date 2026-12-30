// The bots' repository on this machine (its README says how it is laid out): what is in it, and the changes a person
// makes. Its own `bin/memory` checks, commits and undoes, as it does for the bots.
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { invalid } from "@earendil-works/pi-roam/v1";
import { INDEX, type Memory, type Note, type Save } from "./contract.ts";
import { messages } from "./messages.ts";

const run = promisify(execFile);

/** Read at each call, so a test can point it elsewhere. */
export const botsFolder = (): string => process.env.PI_BOTS_FOLDER ?? join(homedir(), "Bots");

/** The folder bot `bot` works in. */
export const memoryOf = (bot: string): string => join(botsFolder(), bot, "memory");

/** What `read` answers, or `missing` for no such file or folder; any other failure is thrown, never shown as empty. */
const orMissing = <T, M>(read: Promise<T>, missing: M): Promise<T | M> =>
	read.catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") return missing;
		throw error;
	});

const textOf = (path: string): Promise<string | undefined> => orMissing(readFile(path, "utf8"), undefined);

const gone = () => invalid("args", "bots: no such bot or note", { message: messages.message("gone") });

/** Makes bot `id`'s folder and commits it; one that is there already is taken as it is. Answers where its chat works. */
export async function makeFolder(id: string, name: string): Promise<string> {
	const root = botsFolder();
	if ((await textOf(join(root, "bin", "memory"))) === undefined)
		throw invalid("args", `bots: no repository in ${root}`, { message: messages.message("noFolder", root) });
	const memory = memoryOf(id);
	if ((await textOf(join(memory, INDEX))) !== undefined) return memory;
	try {
		await mkdir(memory, { recursive: true });
		await writeFile(join(root, id, INDEX), instructionsOf(name));
		await writeFile(join(memory, INDEX), `# ${name}'s memory\n\n## Index\n`);
		await run("git", ["add", "--", id], { cwd: root });
		await run("git", ["commit", "--quiet", "-m", `Make ${name}`, "--", id], { cwd: root });
	} catch (error) {
		await rm(join(root, id), { recursive: true, force: true });
		throw error;
	}
	return memory;
}

/** What a new bot starts with. It changes this itself as the person tells it what they want. */
const instructionsOf = (name: string): string => `# ${name}

You are ${name}, the person's own assistant and companion. Be brief, warm and direct. Say what you think.

You don't know yet what they want from you. In your first answer, greet them in a line and ask what you should help
with. When they tell you, write it below in this file, in their words, and save who they are in your memory.

This file is \`../AGENTS.md\` from where you work. Change it when they tell you to behave differently, and commit it:
\`git commit -m "<what changed>" -- ../AGENTS.md\`.

Longer work goes in a thread, so this chat stays free: start a subagent for it, with a short title as its name, and go on
here. Don't wait for it. Threads share your memory: read a note again right before you change it.

## What they want from you

Not known yet.
`;

export async function readMemory(bot: string): Promise<Memory> {
	const folder = memoryOf(bot);
	const index = await textOf(join(folder, INDEX));
	if (index === undefined) throw gone();
	const about = new Map(
		[...index.matchAll(/^- \[[^\]]*\]\(([^)]+)\):? ?(.*)$/gm)].map(([, name, line]) => [name, line ?? ""]),
	);
	const notesIn = async (part: "" | "archive/"): Promise<Note[]> => {
		const files = await orMissing(readdir(join(folder, part)), []);
		const names = files.filter((file) => file.endsWith(".md") && file !== INDEX).sort();
		return Promise.all(
			names.map(async (file) => ({
				name: part + file,
				about: about.get(part + file) ?? "",
				text: (await textOf(join(folder, part, file))) ?? "",
				archived: part !== "",
			})),
		);
	};
	const [notes, archived, log] = await Promise.all([notesIn(""), notesIn("archive/"), memoryTool(folder, "log")]);
	return { index, notes: [...notes, ...archived], saves: JSON.parse(log.said) as Save[] };
}

export async function writeNote(bot: string, note: string, was: string, text: string): Promise<void> {
	const path = join(memoryOf(bot), note);
	const now = await textOf(path);
	if (now === undefined) throw gone();
	if (now !== was) throw invalid("args", "bots: the note changed", { message: messages.message("changed") });
	await saveChange(bot, `Edited by hand: ${note}`, {
		change: () => writeFile(path, text),
		restore: () => writeFile(path, was),
	});
}

export async function forgetNote(bot: string, note: string): Promise<void> {
	const folder = memoryOf(bot);
	const text = await textOf(join(folder, note));
	const index = await textOf(join(folder, INDEX));
	if (text === undefined || index === undefined || note === INDEX) throw gone();
	const without = index.split("\n").filter((line) => !line.includes(`](${note})`));
	await saveChange(bot, `Forgotten by hand: ${note}`, {
		change: async () => {
			await rm(join(folder, note));
			await writeFile(join(folder, INDEX), without.join("\n"));
		},
		restore: async () => {
			await writeFile(join(folder, note), text);
			await writeFile(join(folder, INDEX), index);
		},
	});
}

export async function undoSave(bot: string, commit: string): Promise<void> {
	const { ok, said } = await memoryTool(memoryOf(bot), "undo", commit);
	if (ok) return;
	const why = said.replace(/^not undone: /, "");
	throw invalid("args", `bots: ${said}`, { message: messages.message("notUndone", why) });
}

type Change = { readonly change: () => Promise<void>; readonly restore: () => Promise<void> };

/** Makes the change and commits the memory; when either fails or is refused, puts it back as it was and says why. */
async function saveChange(bot: string, what: string, { change, restore }: Change): Promise<void> {
	try {
		await change();
		const { ok, said } = await memoryTool(memoryOf(bot), "save", what);
		if (ok) return;
		const why = said.split("\n")[0] ?? "";
		throw invalid("args", `bots: ${said}`, { message: messages.message("refused", why) });
	} catch (error) {
		await restore();
		throw error;
	}
}

/** Runs the repository's `bin/memory` in `folder`; its status 1 is a refusal, any other failure is thrown. */
async function memoryTool(folder: string, ...args: string[]): Promise<{ readonly ok: boolean; readonly said: string }> {
	try {
		const { stdout } = await run(join(botsFolder(), "bin", "memory"), args, { cwd: folder });
		return { ok: true, said: stdout.trim() };
	} catch (error) {
		const { code, stdout, stderr } = error as { code?: unknown; stdout?: string; stderr?: string };
		if (code !== 1 || stderr) throw error;
		return { ok: false, said: (stdout ?? "").trim() };
	}
}

/** Whether everything in memory folder `folder` is committed: a save `bin/memory` refused leaves its changes there. */
export async function isSaved(folder: string): Promise<boolean> {
	const { stdout } = await run("git", ["status", "--porcelain", "--", "."], { cwd: folder });
	return stdout.trim() === "";
}
