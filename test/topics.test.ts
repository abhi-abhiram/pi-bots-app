// Moving a topic of the main chat to a thread that is a session, and back: on real workers with a test model, stopped in
// between, with images and files, and after a summary. Which entries leave the chat is `planMove`'s, in `thread-talk.ts`.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { type SessionId, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import {
	BotThreads,
	BotWork,
	ChatSide,
	ThreadAskEntry,
	ThreadBackEntry,
	ThreadMovedEntry,
	ThreadStayedEntry,
} from "../sessions-contract.ts";
import { ThreadStore } from "../sessions-server.ts";
import { type BotsWorld, botsWorld, pause } from "./bots-world.ts";
import { run, type World } from "./world.ts";

let b: BotsWorld;
let w: World;
before(async () => {
	b = await botsWorld();
	w = b.w;
});
after(() => b.close());

/** The bot's answer that moves the messages with these words; `shared` are copied. */
const move = (words: readonly string[], more: { shared?: readonly string[]; task?: string; title?: string } = {}) =>
	run(`const { entries } = await tools.pi__context__tools__read({ mode: "range", from: 1, limit: 50 });
		const of = (words) => words.map((word) => entries.find(({ text }) => text?.includes(word)).entry);
		return await tools.abhi__bots__threads__move({ title: ${JSON.stringify(more.title ?? "Trains")}, note: "Nothing booked yet.",
			messages: of(${JSON.stringify(words)}), shared: of(${JSON.stringify(more.shared ?? [])}),
			${more.task === undefined ? "" : `task: ${JSON.stringify(more.task)},`} });`);
const landed = (session: SessionId, count = 1) =>
	w.eventually("the topic out", async () => (await b.entriesOf(session, ThreadMovedEntry)).length === count, 60);
const cameBack = (session: SessionId) =>
	w.eventually("it back", async () => (await b.entriesOf(session, ThreadBackEntry)).length === 1, 60);
const outOf = async (session: SessionId) =>
	(await b.entriesOf(session, ThreadMovedEntry))[0]! as EntryRecord & { data: { session: SessionId; count: number } };
const undo = (session: SessionId, { id }: EntryRecord) =>
	w.as(w.by, async (ctx) => (await ctx.get(BotThreads, {})).undoMove({ session, entry: id }, ctx));
const undone = (session: SessionId, { id }: EntryRecord) =>
	w.as(w.by, async (ctx) => (await ctx.get(BotThreads, {})).moveUndone({ session, entry: id }, ctx));

/** A bot whose chat spoke of tea and of trains. */
const talked = async (name: string, script: readonly string[]) => {
	const bot = await b.bot(name, ["Green tea.", "By train.", ...script]);
	await w.say(bot.session, "Which tea?");
	await w.answered(bot.session, 1);
	await w.say(bot.session, "And the trains?");
	await w.answered(bot.session, 2);
	return bot;
};

it("moves a topic and brings it back, whole after a stop of the server at any moment", async () => {
	for (const ms of [0, 150, 700]) {
		const { session, project } = await talked(`Topic ${ms}`, [move(["And the trains", "By train"]), "Moved."]);
		await w.say(session, "Move the trains to a thread");
		await w.eventually("it asked", async () => JSON.stringify(await w.entries(session)).includes("toolResult"));
		await pause(ms);
		await w.restart();
		await landed(session);
		const out = await outOf(session);
		assert.equal((await b.names(project)).filter((name) => name === "Trains").length, 1, `${ms} ms`);
		const thread = JSON.stringify(await w.entries(out.data.session));
		assert.match(thread, /And the trains\?[\s\S]*By train\.[\s\S]*Nothing booked yet/);
		assert.equal(thread.split("Your note on it").length, 2, "given once");
		assert.equal((await w.answers(out.data.session)).answers.length, 0, "it waits for the person");
		const now = await b.contextOf(session);
		assert.match(now, /Which tea/);
		assert.doesNotMatch(now, /And the trains|By train/);
		assert.equal(await undone(session, out), false);

		await Promise.all([undo(session, out), undo(session, out)]);
		if (ms === 150) await w.restart();
		await cameBack(session);
		assert.equal(await undone(session, out), true);
		assert.match(await b.contextOf(session), /Which tea[\s\S]*Green tea[\s\S]*And the trains[\s\S]*By train/);
		assert.match(JSON.stringify(await w.entries(out.data.session)), /By train/, "the thread keeps its copy");
	}
});

it("has the topic in both places while the chat still answers, also through a stop, and does what was asked there", async () => {
	const file = join(w.folder, `go-${uuidv7()}`);
	const wait = callAnswer("bash", { command: `until [ -e "${file}" ]; do sleep 0.1; done` });
	const topic = move(["And the trains", "By train"], { task: "Compare the fares" });
	const { session, project } = await talked("Halfway", [topic, wait, "Moved."]);
	await w.say(session, "Move the trains to a thread, and compare the fares");
	const thread = async () =>
		(await w.children(project)).find(({ name }) => name === "Trains")?.workspace as SessionId | undefined;
	await w.eventually("the thread asked", async () => {
		const made = await thread();
		return made !== undefined && (await b.entriesOf(made, ThreadAskEntry)).length === 1;
	});
	assert.match(JSON.stringify(await b.entriesOf((await thread())!, ThreadAskEntry)), /Compare the fares/);
	assert.match(await b.contextOf(session), /By train/, "in both, not in neither");
	await w.restart();
	await writeFile(file, "");
	await landed(session);
	assert.doesNotMatch(await b.contextOf(session), /By train/);
	assert.equal((await b.names(project)).filter((name) => name === "Trains").length, 1);
});

it("keeps the topic in the chat where the thread can't be made, and says so there", async () => {
	const { session, project } = await talked("Refused", [move(["And the trains", "By train"]), "Moved."]);
	await w.setRole(project, session, "viewer");
	await w.say(session, "Move the trains to a thread");
	await w.answered(session, 3);
	await w.eventually("it said", async () => (await b.entriesOf(session, ThreadStayedEntry)).length === 1);
	const [told] = await b.entriesOf(session, ThreadStayedEntry);
	assert.match(JSON.stringify(told?.model), /“Trains” did not move to a thread and is still in this chat/);
	assert.match(await b.contextOf(session), /And the trains[\s\S]*By train/);
	assert.deepEqual(await b.entriesOf(session, ThreadMovedEntry), []);
	assert.equal(
		(await b.stored()).some(({ chat }) => chat === session),
		false,
		"no start is left",
	);
});

it("takes along what was done in between, copies a shared message, and moves none twice", async () => {
	const look = run(`return "Fares: 40"`);
	const twice = move(["By train"], { title: "Again" });
	const { session } = await b.bot("Turns", [
		look,
		"By train to Lisbon.",
		"A tea house there.",
		move(["How do I get", "By train to"], { shared: ["Tea in Lisbon"] }),
		"Moved.",
		twice,
		"It can't.",
	]);
	await w.say(session, "How do I get to Lisbon?");
	await w.answered(session, 1);
	await w.say(session, "Tea in Lisbon?");
	await w.answered(session, 2);
	await w.say(session, "Move the way there");
	assert.match(await w.answered(session, 3), /moved\\":2,\\"copied\\":3[\s\S]*toolResults\\":1/);
	await landed(session);
	const out = await outOf(session);
	assert.match(
		JSON.stringify(await w.entries(out.data.session)),
		/How do I get[\s\S]*By train to[\s\S]*Tea in Lisbon/,
	);
	assert.match(await b.contextOf(session), /Tea in Lisbon/);
	await w.say(session, "Again");
	assert.match(await w.answered(session, 4), /already moved to a thread/);
	assert.equal((await b.entriesOf(session, ThreadMovedEntry)).length, 1);
});

const IMAGE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

it("takes a message's image and file along, and brings them back after a summary too", async () => {
	const { session } = await b.bot("Images", [
		"Hello.",
		move(["Where is it"], { title: "Place" }),
		"Moved.",
		"Noted.",
		"SUMMARY of it all",
	]);
	await w.say(session, "Hello?");
	await w.answered(session, 1);
	// As the person's message with an image and a mentioned file is stored.
	const text = "Where is it? See @plan.txt";
	const at = text.indexOf("@plan.txt");
	const mention = { type: "test.file", subject: null, label: "plan.txt", at, end: at + 9, outcome: "expanded" };
	const content = [
		{ type: "text", text: "FILE: house number 7" },
		{ type: "image", data: IMAGE, mimeType: "image/png" },
	];
	const author = { kind: "person", person: w.by.person, name: "P" } as const;
	const { entry, content: parts } = inputDraft(author, text, [{ mention, content }] as never);
	await w.asServer(async (ctx) =>
		(await ctx.get(ChatSide, { session })).write(
			{ request: "image", kind: entry.kind, data: entry.data, parts },
			ctx,
		),
	);
	await w.say(session, "Move the place");
	assert.doesNotMatch(await w.answered(session, 2), /Script failed/);
	await landed(session);
	const out = await outOf(session);
	const has =
		/Where is it\?[\s\S]*"type":"image"[\s\S]*house number 7|Where is it\?[\s\S]*house number 7[\s\S]*"type":"image"/;
	assert.match(JSON.stringify(await w.entries(out.data.session)), has);

	// A summary that replaces them: an edit doesn't reach back behind it.
	await w.say(session, `Long ${"word ".repeat(24_000)}`);
	await w.answered(session, 3);
	await w.as(w.by, async (ctx) => {
		const chat = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
		await withTicks(chat, "configure")!.compact({}, ctx);
	});
	await w.eventually("a summary", async () => (await w.entries(session)).some(({ kind }) => kind === "pi.compaction"));
	await undo(session, out);
	await cameBack(session);
	const [back] = await b.entriesOf(session, ThreadBackEntry);
	assert.match(JSON.stringify(back?.model), has, "as text, with what came with it");
});

it("brings all of a topic back where a summary took its place between the pick and the landing", async () => {
	const file = join(w.folder, `go-${uuidv7()}`);
	const wait = callAnswer("bash", { command: `until [ -e "${file}" ]; do sleep 0.1; done` });
	const topic = move(["And the trains", "By train"]);
	const { session, project } = await b.bot("Summed", [
		"Green tea.",
		"By train.",
		"Noted.",
		topic,
		wait,
		"Moved.",
		"SUMMARY one",
		"SUMMARY two",
	]);
	for (const [n, text] of ["Which tea?", "And the trains?", `Long ${"word ".repeat(24_000)}`].entries()) {
		await w.say(session, text);
		await w.answered(session, n + 1);
	}
	await w.say(session, "Move the trains");
	await w.eventually("the thread", async () => (await b.names(project)).includes("Trains"));
	await w.as(w.by, async (ctx) => {
		const chat = await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN });
		await withTicks(chat, "configure")!.compact({}, ctx);
	});
	await writeFile(file, "");
	await landed(session);
	const kinds = (await w.entries(session)).map(({ kind }) => kind);
	assert.ok(kinds.indexOf("pi.compaction") < kinds.indexOf(ThreadMovedEntry.kind), kinds.join(" "));
	await undo(session, await outOf(session));
	await cameBack(session);
	const [back] = await b.entriesOf(session, ThreadBackEntry);
	assert.match(JSON.stringify(back?.model), /is back in this chat[\s\S]*And the trains\?[\s\S]*By train\./);
});

it("ends a move whose half-made thread was archived: the topic stays, and no start is left", async () => {
	const { session, project } = await talked("Givesup", [move(["And the trains", "By train"]), "Moved."]);
	const row = async () => (await b.stored()).find(({ chat }) => chat === session);
	await w.say(session, "Move the trains");
	let made: SessionId | null | undefined;
	while (!made) {
		made = (await row())?.session;
		await pause(5);
	}
	// Refused while it is still being made.
	const put = () =>
		w.archive(project, made!, true).then(
			() => true,
			() => false,
		);
	while (!(await put())) await pause(5);
	assert.equal((await row())?.done, false, "still half made");
	await w.eventually("it said", async () => (await b.entriesOf(session, ThreadStayedEntry)).length === 1, 60);
	assert.deepEqual(await b.entriesOf(session, ThreadMovedEntry), []);
	assert.match(await b.contextOf(session), /And the trains[\s\S]*By train/);
	assert.equal((await row())?.done, true, "listed as archived, not as starting");
});

it("puts the thread of a move away that gives up, with what it was given", async () => {
	const { id, session, project } = await b.bot("Away", ["Hello."]);
	const thread = await w.session(project, "Half", ["ok"], false);
	const entry = { request: "topic:x", kind: "abhi.bots.from-chat", data: {}, parts: [{ type: "text", text: "Said" }] };
	await w.asServer(async (ctx) => (await ctx.get(ChatSide, { session: thread })).write(entry, ctx));
	const start = {
		bot: id,
		chat: session,
		request: `${session}:move:1`,
		title: "Half",
		text: "",
		person: null,
		name: "",
	};
	const rest = { moves: true, at: Date.now(), session: thread, done: false, given: [], missing: [], held: null };
	await w.asServer(async (ctx) => (await ctx.get(ThreadStore, {})).add({ ...start, ...rest, changes: 0 }, ctx));
	await w.as(w.agentsOf(session), async (ctx) =>
		(await ctx.get(BotWork, { session })).cancel({ request: "move:1" }, ctx),
	);
	assert.deepEqual(await b.names(project), ["Away"]);
	assert.equal((await b.stored()).find((row) => row.session === thread)?.done, true);
});
