// The bots' repository on this machine (its README says how it is laid out): what is in it, and the changes a person
// makes. Its own `bin/memory` checks, commits and undoes, as it does for the bots.
import { execFile } from "node:child_process";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { invalid } from "@earendil-works/pi-roam/v1";
import { type Bot, INDEX, type Memory, type Note, type Save } from "./contract.ts";
import { messages } from "./messages.ts";

const run = promisify(execFile);

/** Read at each call, so a test can point it elsewhere. */
export const botsFolder = (): string =>
	process.env.PI_BOTS_FOLDER ?? join(homedir(), "Developer", "personal", "pi-bots");

const memoryOf = (bot: string): string => join(botsFolder(), bot, "memory");

/** `undefined` for no such file. */
const textOf = async (path: string): Promise<string | undefined> => {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
};

const gone = () => invalid("args", "bots: no such bot or note", { message: messages.message("gone") });

/** Every folder with instructions and a memory is a bot: "# Pi, the personal bot" names and describes it. Pi is first. */
export async function listBots(): Promise<Omit<Bot, "project">[]> {
	const entries = await readdir(botsFolder(), { withFileTypes: true }).catch(() => []);
	const ids = entries.filter((entry) => entry.isDirectory() && /^[a-z0-9][a-z0-9-]{0,39}$/.test(entry.name));
	const found = await Promise.all(
		ids.map(async ({ name: id }) => {
			const text = await textOf(join(botsFolder(), id, INDEX));
			if (text === undefined || (await textOf(join(memoryOf(id), INDEX))) === undefined) return [];
			const [name = id, ...about] = (/^# (.+)$/m.exec(text)?.[1] ?? id).split(", ");
			return [{ id, name, about: about.join(", "), folder: memoryOf(id) }];
		}),
	);
	const rank = (id: string) => (id === "pi" ? "" : id);
	return found.flat().sort((a, b) => rank(a.id).localeCompare(rank(b.id)));
}

export async function readMemory(bot: string): Promise<Memory> {
	const folder = memoryOf(bot);
	const index = await textOf(join(folder, INDEX));
	if (index === undefined) throw gone();
	const about = new Map(
		[...index.matchAll(/^- \[[^\]]*\]\(([^)]+)\):? ?(.*)$/gm)].map(([, name, line]) => [name, line ?? ""]),
	);
	const notesIn = async (part: "" | "archive/"): Promise<Note[]> => {
		const files = await readdir(join(folder, part)).catch(() => []);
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
	await writeFile(path, text);
	await saveOr(bot, `Edited by hand: ${note}`, () => writeFile(path, was));
}

export async function forgetNote(bot: string, note: string): Promise<void> {
	const folder = memoryOf(bot);
	const text = await textOf(join(folder, note));
	const index = await textOf(join(folder, INDEX));
	if (text === undefined || index === undefined || note === INDEX) throw gone();
	const without = index.split("\n").filter((line) => !line.includes(`](${note})`));
	await rm(join(folder, note));
	await writeFile(join(folder, INDEX), without.join("\n"));
	await saveOr(bot, `Forgotten by hand: ${note}`, async () => {
		await writeFile(join(folder, note), text);
		await writeFile(join(folder, INDEX), index);
	});
}

export async function undoSave(bot: string, commit: string): Promise<void> {
	const { ok, said } = await memoryTool(memoryOf(bot), "undo", commit);
	if (!ok) throw invalid("args", `bots: ${said}`, { message: messages.message("notUndone") });
}

/** Commits the memory, or puts it back as it was with `restore` and says why. */
async function saveOr(bot: string, what: string, restore: () => Promise<void>): Promise<void> {
	const { ok, said } = await memoryTool(memoryOf(bot), "save", what);
	if (ok) return;
	await restore();
	const why = said.split("\n")[0] ?? "";
	throw invalid("args", `bots: ${said}`, { message: messages.message("refused", why) });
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
