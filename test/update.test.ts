// The update from the live version, in which a topic moved to a thread beside the chat: what moved keeps its entries and
// can be undone, and a move or an undo that was under way goes on.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { makeFolder } from "../folder.ts";
import { BotStore } from "../server.ts";
import { BotThreads, ChatSide } from "../sessions-contract.ts";
import { botsRepository } from "./bots-folder.ts";
import { noOldVersion, oldVersion } from "./old-version.ts";
import { run, testWorld } from "./world.ts";

const MOVED = "abhi.bots.thread-moved";
const BACK = "abhi.bots.thread-back";
const move = (title: string, words: readonly string[]) =>
	run(`const { entries } = await tools.pi__context__tools__read({ mode: "range", from: 1, limit: 50 });
		const of = (words) => words.map((word) => entries.find(({ text }) => text?.includes(word)).entry);
		return await tools.abhi__bots__threads__move({ title: "${title}", note: "Book soon.", messages: of(${JSON.stringify(words)}) })`);

it(
	"keeps topics that moved before the update, their undo, and what was under way",
	{ skip: noOldVersion },
	async () => {
		const repository = await botsRepository();
		const version = await oldVersion();
		const w = await testWorld([version.live]);
		try {
			const wait = (file: string) =>
				callAnswer("bash", { command: `until [ -e "${file}" ]; do sleep 0.1; done; echo waited` });
			const bot = async (name: string, script: readonly string[]) => {
				const id = `${name.toLowerCase()}-${uuidv7().slice(-6)}`;
				await makeFolder(id, name);
				const session = await w.session(w.pi, name, ["Green tea.", "By train.", ...script], false);
				await w.asServer(async (ctx) => (await ctx.get(BotStore, {})).set({ id, session }, ctx));
				await w.say(session, "Which tea?");
				await w.answered(session, 1);
				await w.say(session, "And the trains?");
				await w.answered(session, 2);
				return session;
			};
			const topic = move("Trains", ["And the trains", "By train"]);
			const of = async (session: SessionId, kind: string) =>
				(await w.entries(session)).filter((entry) => entry.kind === kind);
			const has = (session: SessionId, kind: string) =>
				w.eventually(kind, async () => (await of(session, kind)).length === 1);
			const contextOf = (session: SessionId) =>
				w.asServer(async (ctx) =>
					JSON.stringify((await (await ctx.get(ChatSide, { session })).begin({ text: "-" }, ctx)).from),
				);

			const moved = await bot("Moved", [topic, "Moved.", "More."]);
			await w.say(moved, "Move the trains");
			await has(moved, MOVED);
			const never = join(w.folder, "never");
			const undoing = await bot("Undoing", [
				topic,
				"Moved.",
				wait(never),
				"Waited.",
				"Without the trains.",
				"With the trains.",
			]);
			await w.say(undoing, "Move the trains");
			await has(undoing, MOVED);
			// The test model answers by how many of its answers are in the context, and one has left it: "Moved." once more.
			await w.say(undoing, "Thanks");
			await w.answered(undoing, 4);
			await w.say(undoing, "Something long");
			await w.eventually("it at work", async () => (await w.answers(undoing)).state === "working");
			const [mark] = await of(undoing, MOVED);
			await w.as(w.by, async (ctx) => {
				// As the old page called it.
				const bots = (await ctx.get(version.OldBots, {})) as unknown as {
					undoMove: (args: object, ctx: unknown) => Promise<null>;
				};
				const { conversation } = mark!.data as { conversation: string };
				await bots.undoMove({ session: undoing, conversation, entry: mark!.id }, ctx);
			});
			const gate = join(w.folder, "move");
			const moving = await bot("Moving", [topic, wait(gate), "Moved."]);
			await w.say(moving, "Move the trains");
			await w.eventually("the move under way", async () =>
				JSON.stringify(await w.entries(moving)).includes("until ["),
			);
			assert.equal((await of(moving, MOVED)).length + (await of(undoing, BACK)).length, 0);

			await version.update();
			await w.restart();
			await writeFile(gate, "");

			// Moved before: out of the bot's context, and back with Undo, once.
			assert.doesNotMatch(await contextOf(moved), /By train/);
			const [out] = await of(moved, MOVED);
			const undone = () =>
				w.as(w.by, async (ctx) =>
					(await ctx.get(BotThreads, {})).moveUndone({ session: moved, entry: out!.id }, ctx),
				);
			const undo = () =>
				w.as(w.by, async (ctx) =>
					(await ctx.get(BotThreads, {})).undoMove({ session: moved, entry: out!.id }, ctx),
				);
			assert.equal(await undone(), false);
			await Promise.all([undo(), undo()]);
			assert.equal(await undone(), true);
			await has(moved, BACK);
			assert.match(await contextOf(moved), /And the trains[\s\S]*By train/);

			await w.answers(undoing);
			await has(undoing, BACK);
			await w.say(undoing, "What do you know?");
			assert.match(await w.answered(undoing, 6), /With the trains/);

			await w.answers(moving);
			await has(moving, MOVED);
			assert.doesNotMatch(await contextOf(moving), /By train/);
			assert.doesNotMatch(JSON.stringify(await w.entries(moving)), /undefined/);

			// The same once the bot has a project.
			const accepts = await w.as(w.by, async (ctx) => (await ctx.get(Bots, {})).losses({ session: moving }, ctx));
			await w.as(w.by, async (ctx) => (await ctx.get(Bots, {})).toProject({ session: moving, accepts }, ctx));
			const [late] = await of(moving, MOVED);
			await w.as(w.by, async (ctx) =>
				(await ctx.get(BotThreads, {})).undoMove({ session: moving, entry: late!.id }, ctx),
			);
			await has(moving, BACK);
			assert.match(await contextOf(moving), /And the trains[\s\S]*By train/);
		} finally {
			await w.close();
			await version.close();
			await rm(repository, { recursive: true, force: true });
		}
	},
);
