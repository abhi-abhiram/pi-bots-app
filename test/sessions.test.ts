// A bot's threads that are sessions, on a real server and real workers with test models: started by the person and by the
// bot, gone on with after a stop, and what they tell the main chat.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { callAnswer, person } from "@earendil-works/pi-roam/v1/testing";
import { BotThreads, BotWork, ThreadAskEntry, ThreadCardEntry, ThreadLineEntry } from "../sessions-contract.ts";
import { ThreadStore } from "../sessions-server.ts";
import { type BotsWorld, botsWorld, pause } from "./bots-world.ts";
import { run, type World } from "./world.ts";

const NEW = { moves: false, done: false, given: [], missing: [], held: null, changes: 0 };

let b: BotsWorld;
let w: World;
before(async () => {
	b = await botsWorld();
	w = b.w;
});
after(() => b.close());

it("starts one while the bot is answering, with the last messages as background", async () => {
	const file = join(w.folder, `go-${uuidv7()}`);
	const wait = callAnswer("bash", { command: `until [ -e "${file}" ]; do sleep 0.1; done` });
	const { session, project } = await b.bot("Busy", ["Lisbon is sunny.", wait, "Main done."]);
	await w.say(session, "How is Lisbon?");
	await w.answered(session);
	await w.say(session, "A long question");
	await w.eventually("the chat at work", async () => (await w.answers(session)).state === "working");
	const request = uuidv7();
	const twice = await Promise.all([
		b.start(session, "Find a hotel", request),
		b.start(session, "Find a hotel", request),
	]);
	const { session: thread, title } = await b.start(session, "Find a hotel", request);
	assert.equal(title, "Find a hotel");
	assert.deepEqual([...new Set(twice.map((each) => each.session))], [thread]);
	const said = await w.answered(thread);
	assert.match(said, /Lisbon is sunny[\s\S]*Find a hotel[\s\S]*Lisbon is sunny/, "its model has the same script");
	assert.equal((await w.answers(session)).state, "working", "the chat still answers");
	assert.equal((await b.entriesOf(thread, ThreadAskEntry)).length, 1);
	const info = await w.info(thread);
	assert.deepEqual([info.name, info.parent, info.private], ["Find a hotel", project, true]);
	await writeFile(file, "");
	await w.eventually("its card", async () => (await b.entriesOf(session, ThreadCardEntry)).length === 1);
});

it("tells the main chat the start of its first answer, in a line that starts no run, and nothing of the next", async () => {
	const { session } = await b.bot("Liner", [`The train wins. ${"More of it. ".repeat(60)}`, "Second."]);
	const { session: thread } = await b.start(session, "Compare the fares");
	await w.answered(thread);
	await w.eventually("its line", async () => (await b.entriesOf(session, ThreadLineEntry)).length === 1);
	await w.say(thread, "And tomorrow?");
	await w.answered(thread, 2);
	await pause(1_000);
	const lines = await b.entriesOf(session, ThreadLineEntry);
	assert.equal(lines.length, 1);
	const line = JSON.stringify(lines[0]!.model);
	assert.match(line, /Thread “Compare the fares”: The train wins\./);
	assert.ok(line.length < 450, `${line.length}`);
	assert.equal((await w.answers(session)).answers.length, 0, "no run in the main chat");
});

it("is started by the bot itself, and tells it a line in its own words", async () => {
	// The thread has the chat's model, so the same script; each does what its tools let it.
	const begin = run(`if ("abhi__bots__thread__tell" in tools) {
			if ("abhi__bots__threads__start" in tools) return "a thread that starts threads";
			return await tools.abhi__bots__thread__tell({ line: "The train wins." });
		}
		return await tools.abhi__bots__threads__start({ title: "Fares", task: "Compare the fares" });`);
	const { session, project } = await b.bot("Starter", [begin, "Done here."]);
	await w.say(session, "Compare the fares in a thread");
	await w.answered(session);
	const thread = (await w.children(project)).find(({ name }) => name === "Fares")!.workspace as SessionId;
	await w.answered(thread);
	await w.eventually("its line", async () => (await b.entriesOf(session, ThreadLineEntry)).length === 1);
	await pause(1_000);
	const lines = JSON.stringify(await b.entriesOf(session, ThreadLineEntry));
	assert.match(lines, /The train wins/);
	assert.doesNotMatch(lines, /Done here/, "told by itself, so no more than that");
	assert.equal((await w.answers(session)).answers.length, 1);
	const [asked] = await b.entriesOf(thread, ThreadAskEntry);
	assert.match(JSON.stringify(asked), /Main chat[\s\S]*Compare the fares in a thread[\s\S]*Compare the fares/);
});

it("goes on with a start the server was stopped in, with no empty chat left", async () => {
	const { session, project } = await b.bot("Cut", ["Hello."]);
	for (const [n, ms] of [0, 30, 80, 200, 500].entries()) {
		const text = `Cut ${n}`;
		const request = uuidv7();
		const first = b.start(session, text, request).catch(() => undefined);
		await pause(ms);
		await w.restart();
		await first;
		// Stopped before it was stored, nothing is left of it and the page asks for it again.
		const known = (await b.stored()).some((row) => row.request.endsWith(request));
		const { session: thread } = known ? await b.resume(request) : await b.start(session, text, request);
		await w.answered(thread);
		assert.equal((await b.entriesOf(thread, ThreadAskEntry)).length, 1);
		assert.equal((await b.names(project)).filter((name) => name === text).length, 1, `${ms} ms`);
		const cards = (await b.entriesOf(session, ThreadCardEntry)).filter((each) => JSON.stringify(each).includes(text));
		assert.equal(cards.length, 1);
	}
});

it("takes the chat that was made and not stored, and leaves the person's own of that name alone", async () => {
	const { id, session, project } = await b.bot("Gap", ["Hello."]);
	const theirs = await w.session(project, "Hotel", ["Mine."], false);
	await w.say(theirs, "My own chat");
	await w.answered(theirs);
	const made = await w.session(project, "Hotel", ["Hello."], false);
	const request = uuidv7();
	const row = { bot: id, chat: session, request: `${w.by.person}:${request}`, title: "Hotel", text: "Find a hotel" };
	const rest = { person: w.by.person, name: "P", at: Date.now(), session: null, ...NEW };
	await w.asServer(async (ctx) => (await ctx.get(ThreadStore, {})).add({ ...row, ...rest }, ctx));
	assert.equal((await b.resume(request)).session, made);
	assert.equal((await b.names(project)).filter((name) => name === "Hotel").length, 2);
});

it("goes on by itself with a start of the bot's own", async () => {
	const { id, session, project } = await b.bot("Alone", ["Hello."]);
	const row = { bot: id, chat: session, request: `${session}:1`, title: "Its own", text: "Do it", person: null };
	const rest = { name: "", at: Date.now(), session: null, ...NEW };
	await w.asServer(async (ctx) => (await ctx.get(ThreadStore, {})).add({ ...row, ...rest }, ctx));
	await w.restart();
	await w.say(session, "Hi");
	await w.eventually("it done", async () => (await b.stored()).some((each) => each.title === "Its own" && each.done));
	assert.ok((await b.names(project)).includes("Its own"));
});

const agentsWork = <T>(session: SessionId, act: (work: Work, ctx: Ctx) => Promise<T>) =>
	w.as(w.agentsOf(session), async (ctx) => act(await ctx.get(BotWork, { session }), ctx));
type Ctx = Parameters<Parameters<World["asServer"]>[0]>[0];
const getWork = (ctx: Ctx, session: SessionId) => ctx.get(BotWork, { session });
type Work = Awaited<ReturnType<typeof getWork>>;
/** Stores a start of the bot's own as one that was cut off. */
const cutOff = (id: string, session: SessionId, title: string, made: SessionId | null = null) =>
	w.asServer(async (ctx) =>
		(await ctx.get(ThreadStore, {})).add(
			{
				bot: id,
				chat: session,
				request: `${session}:${title}`,
				title,
				text: `Do ${title}`,
				person: null,
				name: "",
				at: Date.now(),
				session: made,
				...NEW,
			},
			ctx,
		),
	);
const STARTS = run(`return "abhi__bots__threads__start" in tools
	? await tools.abhi__bots__threads__start({ title: "Slow", task: "Work" }) : "a thread"`);

it("forgets a start the person stopped the bot in, and leaves no chat of it", async () => {
	const { session, project } = await b.bot("Halted", [STARTS, "Done.", "Then."]);
	await w.say(session, "Start one");
	await w.eventually("it starting", async () => (await b.stored()).some(({ chat }) => chat === session));
	await w.asServer(async (ctx) => (await ctx.get(SessionControl, { session })).stop({}, ctx));
	await w.eventually("it forgotten", async () => !(await b.stored()).some(({ chat }) => chat === session), 10);
	await w.restart();
	await w.say(session, "Hi");
	await w.answered(session);
	await pause(1_000);
	assert.deepEqual(await b.names(project), ["Halted"]);
});

it("goes on with a start of the bot's own that the server was stopped in", async () => {
	const { session, project } = await b.bot("Interrupted", [STARTS, "Done.", "Then."]);
	await w.say(session, "Start one");
	await w.eventually("it starting", async () => (await b.stored()).some(({ chat }) => chat === session));
	await w.restart();
	await w.answers(session);
	await w.eventually("it done", async () => (await b.stored()).some(({ chat, done }) => chat === session && done));
	assert.deepEqual((await b.names(project)).sort(), ["Interrupted", "Slow"]);
});

it("goes on with the bot's other starts where one can't go on, and ends that one", async () => {
	const { id, session, project } = await b.bot("Blocked", ["Hello."]);
	const archived = await w.session(project, "Put away", ["x"], false);
	const gone = await w.session(project, "Deleted", ["x"], false);
	// Refused while they are still being made.
	const soon = (what: string, act: () => Promise<unknown>) =>
		w.eventually(what, () =>
			act().then(
				() => true,
				() => false,
			),
		);
	await soon("it archived", () => w.archive(project, archived, true));
	await soon("it deleted", () =>
		w.as(w.by, async (ctx) =>
			withTicks(await ctx.get(Workspace, { workspace: project }), "move")!.removeWorkspace({ workspace: gone }, ctx),
		),
	);
	await cutOff(id, session, "Put away", archived);
	await cutOff(id, session, "Deleted", gone);
	await cutOff(id, session, "Fine");
	await agentsWork(session, (work, ctx) => work.resume({}, ctx));
	const rows = (await b.stored()).filter(({ chat }) => chat === session);
	assert.deepEqual(rows.map(({ title, done }) => [title, done]).sort(), [
		["Fine", true],
		["Put away", true],
	]);
});

it("ends a person's start whose main chat was archived meanwhile", async () => {
	const { id, session, project } = await b.bot("Ended", ["Hello."]);
	const made = await w.session(project, "Never asked", ["x"], false);
	const request = uuidv7();
	const row = { bot: id, chat: session, request: `${w.by.person}:${request}`, title: "Never asked", text: "Work" };
	const rest = { person: w.by.person, name: "P", at: Date.now(), session: made, ...NEW };
	await w.asServer(async (ctx) => (await ctx.get(ThreadStore, {})).add({ ...row, ...rest }, ctx));
	await w.archive(project, session, true);
	await assert.rejects(b.resume(request));
	assert.ok(!(await b.stored()).some(({ chat }) => chat === session));
	assert.deepEqual(await b.names(project), []);
});

it("does a start once where it is gone on with twice at once", async () => {
	const { id, session, project } = await b.bot("Doubled", ["Hello."]);
	await cutOff(id, session, "One");
	await cutOff(id, session, "Two");
	const again = { title: "Two", text: "Do Two", request: "Two" };
	await Promise.all([
		agentsWork(session, (work, ctx) => work.resume({}, ctx)),
		agentsWork(session, (work, ctx) => work.start(again, ctx)),
	]);
	assert.deepEqual((await b.names(project)).sort(), ["Doubled", "One", "Two"]);
});

it("names two threads of the same words apart, and never cuts a title inside a character", async () => {
	const { session } = await b.bot("Names", ["Hello."]);
	const same = await Promise.all([b.start(session, "Same"), b.start(session, "Same")]);
	assert.deepEqual(same.map(({ title }) => title).sort(), ["Same", "Same (2)"]);
	assert.equal((await b.start(session, `${"x".repeat(58)}😀 and more`)).title, `${"x".repeat(58)}…`);
});

it("forgets a start that was refused, and is for the owner in a bot's chat", async () => {
	const { session, project } = await b.bot("Refused", ["Hello."]);
	const none = await w.session(b.me, "No bot", ["ok"]);
	await assert.rejects(b.start(none, "Work"), /no bot's chat/);
	const ann = await person(w.server, { name: "Ann", in: [project], role: "admin" }, context);
	await assert.rejects(
		w.as(ann, async (ctx) => (await ctx.get(BotThreads, {})).start({ session, text: "x", request: "x" }, ctx)),
	);
	const root = (await w.info(project)).parent!;
	await w.archive(root, project, true);
	await assert.rejects(b.start(session, "Work"));
	assert.equal(
		(await b.stored()).some(({ chat }) => chat === session),
		false,
	);
});

it("forgets a thread that was deleted for good, and keeps an archived one", async () => {
	const { id, session, project } = await b.bot("Tidy", ["Hello."]);
	const kept = await b.start(session, "Kept");
	const gone = await b.start(session, "Gone");
	await w.answered(kept.session);
	await w.answered(gone.session);
	await w.archive(project, kept.session, true);
	await w.as(w.by, async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: project }), "move")!;
		await move.removeWorkspace({ workspace: gone.session }, ctx);
	});
	// A start that was cut off, whose chat went the same way.
	await cutOff(id, session, "Unfinished", gone.session);
	await w.as(w.by, async (ctx) => (await ctx.get(BotThreads, {})).tidy({ bot: id }, ctx));
	assert.deepEqual(
		(await b.stored()).filter(({ bot }) => bot === id).map(({ title }) => title),
		["Kept"],
	);
});
