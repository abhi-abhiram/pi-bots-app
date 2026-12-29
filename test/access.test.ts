// What access a bot's threads have, on a real server and real workers: a copy of the bot's roles and never more, taken
// back, and checked after Pi Roam's own Restore before the thread does anything.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	Request,
	type SessionId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { BotThreads } from "../sessions-contract.ts";
import { type BotsWorld, botsWorld, pause } from "./bots-world.ts";
import { run, type World } from "./world.ts";

let b: BotsWorld;
let w: World;
let me: WorkspaceId;
let sync: WorkspaceId;
let secret: WorkspaceId;
before(async () => {
	b = await botsWorld();
	({ w, me, sync } = b);
	secret = await w.project(me, "Secret");
});
after(() => b.close());

const makeIn = (place: WorkspaceId, name: string) =>
	run(`return await tools.pi__sessions__session__make({ workspace: "${place}", name: "${name}", shared: true })`);
const held = <T>(act: (it: Awaited<ReturnType<typeof hold>>, ctx: Ctx) => Promise<T>) =>
	w.as(w.by, async (ctx) => act(await hold(ctx), ctx));
type Ctx = Parameters<Parameters<World["asServer"]>[0]>[0];
const hold = (ctx: Ctx) => ctx.get(BotThreads, {});
const access = async (session: SessionId) =>
	(await held((it, ctx) => it.access({ session }, ctx))).map(({ name, role }) => `${name} ${role}`).sort();
const takeBack = (session: SessionId, workspace: WorkspaceId | null = null) =>
	held((it, ctx) => it.takeBack({ session, workspace }, ctx));
const lower = (session: SessionId) => held((it, ctx) => it.lower({ session }, ctx));
const rowOf = async (session: SessionId) => (await b.stored()).find((row) => row.session === session)!;

it("gives a thread the bot's roles, and nothing where the bot is held back", async () => {
	const { session, project } = await b.bot("Copy", ["ok"]);
	await w.setRole(me, session, "editor");
	await w.setRole(sync, session, "viewer");
	await w.setRole(secret, session, "none");
	const { session: thread, missing } = await b.start(session, "Work");
	assert.deepEqual(missing, []);
	assert.deepEqual(await access(thread), ["Me editor", "Sync viewer"]);
	assert.equal(await w.roleOf(me, thread), "editor");
	assert.equal(await w.roleOf(sync, thread), "viewer");
	assert.equal(await w.roleOf(secret, thread), undefined, "the bot has none there");
	assert.equal(await w.roleOf(project, thread), undefined);
	assert.equal((await w.info(thread)).private, true);
	await w.answered(thread);
	// Taken back one at a time, and all of it.
	await takeBack(thread, sync);
	assert.deepEqual(await access(thread), ["Me editor"]);
	await takeBack(thread);
	assert.deepEqual(await access(thread), []);
	assert.equal(await w.roleOf(me, thread), undefined);
	assert.equal(await w.roleOf(me, session), "editor", "the bot keeps its own");
	await w.say(thread, "Go on");
	await w.answered(thread, 2);
});

it("works in the bot's projects with it, for whoever writes to the thread", async () => {
	const { session } = await b.bot("Works", ["ok", makeIn(sync, "By the thread"), "Made."]);
	await w.setRole(me, session, "editor");
	const { session: thread } = await b.start(session, "Work");
	await w.answered(thread);
	const ann = await person(w.server, { name: "Ann", in: [thread], role: "participant" }, context);
	await assert.rejects(w.as(ann, async (ctx) => void (await ctx.get(Workspace, { workspace: sync }))));
	await w.say(thread, "Make one", ann);
	await w.answered(thread, 2);
	assert.ok((await b.names(sync)).includes("By the thread"));
	// It stays Private while it has a role elsewhere.
	await assert.rejects(
		w.as(w.by, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace: thread }), "share")!;
			await share.setPrivate({ private: false }, ctx);
		}),
	);
});

it("started by the bot, has the roles it may pass on, and names the rest", async () => {
	const begin = run(`if (!("abhi__bots__threads__start" in tools)) return "a thread";
		return await tools.abhi__bots__threads__start({ title: "Both", task: "Fix it" })`);
	const { session, project } = await b.bot("Passes", [begin, "Started."]);
	await w.setRole(sync, session, "admin");
	await w.setRole(secret, session, "editor");
	await w.say(session, "Go");
	assert.match(await w.answered(session), /missing[^\]]*Secret[^\]]*editor/);
	const thread = (await w.children(project)).find(({ name }) => name === "Both")!.workspace as SessionId;
	await w.answered(thread);
	assert.deepEqual(await access(thread), ["Sync admin"]);
	assert.equal(await w.roleOf(secret, thread), undefined);
	assert.deepEqual(
		(await rowOf(thread)).missing.map(({ name, role }) => [name, role]),
		[["Secret", "editor"]],
	);
});

it("gives no Admin that the bot has for a while only", async () => {
	const ask = run(
		`return await tools.pi__things__workspace__ask_elevation({ workspace: "${w.pi}", why: "To look around" })`,
	);
	const { session } = await b.bot("Elevated", [ask, "Asked."]);
	await w.setRole(sync, session, "viewer");
	await w.say(session, "Go");
	const request = /"request\\?":\\?"([0-9a-f-]{36})/.exec(await w.answered(session))?.[1];
	assert.ok(request, "it asked");
	await w.as(w.by, async (ctx) =>
		(await ctx.get(Request, { request: request as never })).answer!({ answer: ELEVATED(w.pi) }, ctx),
	);
	await w.eventually("the bot Admin for a while", async () => (await w.roleOf(me, session)) === "admin");
	const { session: thread, missing } = await b.start(session, "Work");
	assert.deepEqual(missing, []);
	assert.deepEqual(await access(thread), ["Sync viewer"]);
	assert.equal(await w.roleOf(me, thread), undefined);
	assert.equal(await w.roleOf(sync, thread), "viewer");
});
const ELEVATED = (workspace: WorkspaceId) => ({ workspace, until: Date.now() + 3_600_000 }) as never;

/** A thread of a bot that has `role` in Sync, whose model makes a session there when asked a second time. */
const threadWith = async (name: string, role: "admin" | "editor") => {
	const { session, project } = await b.bot(name, ["ok", makeIn(sync, `By ${name}`), "Tried.", "More."]);
	await w.setRole(sync, session, role);
	const { session: thread } = await b.start(session, "Work");
	await w.answered(thread);
	return { session, project, thread };
};
const requests = async (thread: SessionId) => (await w.answers(thread)).answers.length;

it("makes a restored thread wait until its role is taken back, where the bot lost its own meanwhile", async () => {
	const { session, project, thread } = await threadWith("Waits", "editor");
	await w.archive(project, thread, true);
	await w.unsetRole(sync, session);
	await w.archive(project, thread, false);
	assert.equal(await w.roleOf(sync, thread), "editor", "Pi Roam's Restore brought it back");
	await w.say(thread, "Make one");
	await w.eventually("it waiting", async () => (await rowOf(thread)).held);
	await pause(3_000);
	assert.equal(await requests(thread), 1, "its model was not asked");
	assert.ok(!(await b.names(sync)).includes("By Waits"));
	await lower(thread);
	assert.equal(await w.roleOf(sync, thread), undefined);
	await w.answered(thread, 2);
	assert.ok(!(await b.names(sync)).includes("By Waits"), "it had no role any more");
	assert.equal((await rowOf(thread)).held, false);
});

it("can be stopped while it waits, and waits again", async () => {
	const { session, project, thread } = await threadWith("Stops", "editor");
	await w.archive(project, thread, true);
	await w.unsetRole(sync, session);
	await w.archive(project, thread, false);
	await w.say(thread, "Make one");
	await w.eventually("it waiting", async () => (await rowOf(thread)).held);
	await w.as(w.by, async (ctx) => {
		const chat = withTicks(await ctx.get(AgentConversation, { session: thread, conversation: ROOT_MAIN }), "stop")!;
		await chat?.abort?.(ctx);
	});
	await w.eventually("it stopped", async () => (await w.answers(thread)).state === "idle", 10);
	await w.say(thread, "Again");
	await pause(3_000);
	assert.ok(!(await b.names(sync)).includes("By Stops"));
	await lower(thread);
	await w.answered(thread, 2);
});

it("lets a restored thread that is Admin there give the role up itself, before it does anything", async () => {
	const { session, project, thread } = await threadWith("Drops", "admin");
	await w.archive(project, thread, true);
	await w.setRole(sync, session, "viewer");
	await w.archive(project, thread, false);
	assert.equal(await w.roleOf(sync, thread), "admin");
	await w.say(thread, "Make one");
	await w.answered(thread, 2);
	assert.equal(await w.roleOf(sync, thread), "viewer", "no more than its bot");
	assert.ok(!(await b.names(sync)).includes("By Drops"));
	assert.equal((await rowOf(thread)).held, false);
});

it("checks before a run goes on that was under way when its thread was archived", async () => {
	const code = `await tools.bash({ command: "sleep 6" });
		return await tools.pi__sessions__session__make({ workspace: "${sync}", name: "By Midway", shared: true })`;
	const { session, project } = await b.bot("Midway", [run(code), "Tried."]);
	await w.setRole(sync, session, "editor");
	const { session: thread } = await b.start(session, "Work");
	await w.eventually("it at work", async () => JSON.stringify(await w.entries(thread)).includes("sleep 6"));
	await pause(1_000);
	await w.archive(project, thread, true);
	await w.unsetRole(sync, session);
	await w.archive(project, thread, false);
	await w.answers(thread);
	await w.eventually("it waiting", async () => (await rowOf(thread)).held);
	await pause(8_000);
	assert.ok(!(await b.names(sync)).includes("By Midway"));
	await lower(thread);
	await w.answered(thread);
	assert.ok(!(await b.names(sync)).includes("By Midway"));
});

it("restores a thread as it was where the bot still has its role", async () => {
	const { project, thread } = await threadWith("Same", "editor");
	await w.archive(project, thread, true);
	await w.archive(project, thread, false);
	await w.say(thread, "Make one");
	await w.answered(thread, 2);
	assert.ok((await b.names(sync)).includes("By Same"));
});

it("leaves a role alone that someone gave the thread by hand", async () => {
	const { session, thread } = await threadWith("Hand", "editor");
	await w.setRole(secret, thread, "viewer");
	await w.setRole(sync, thread, "admin");
	await w.unsetRole(sync, session);
	await w.say(thread, "Make one");
	await w.answered(thread, 2);
	assert.deepEqual(await access(thread), ["Secret viewer", "Sync admin"]);
	assert.ok((await b.names(sync)).includes("By Hand"));
});
