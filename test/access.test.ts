// What access a bot's threads have, on a real server and real workers: a copy of the bot's roles and never more, taken
// back, and checked after Pi Roam's own Restore before the thread does anything.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type KindName,
	NO_THING,
	Request,
	type SessionId,
	ShareList,
	type ThingId,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { AgentConversation, ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { BotThreads, BotWork } from "../sessions-contract.ts";
import { ThreadStore } from "../sessions-server.ts";
import { type BotsWorld, botsWorld, pause } from "./bots-world.ts";
import { Moderator } from "./roles/contract.ts";
import { run, type World } from "./world.ts";

let b: BotsWorld;
let w: World;
let me: WorkspaceId;
let sync: WorkspaceId;
let secret: WorkspaceId;
before(async () => {
	b = await botsWorld([fileURLToPath(new URL("roles", import.meta.url))]);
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
	await w.eventually("it waiting", async () => (await rowOf(thread)).held === "more");
	await pause(3_000);
	assert.equal(await requests(thread), 1, "its model was not asked");
	assert.ok(!(await b.names(sync)).includes("By Waits"));
	await lower(thread);
	assert.equal(await w.roleOf(sync, thread), undefined);
	await w.answered(thread, 2);
	assert.ok(!(await b.names(sync)).includes("By Waits"), "it had no role any more");
	assert.equal((await rowOf(thread)).held, null);
});

it("can be stopped while it waits, and waits again", async () => {
	const { session, project, thread } = await threadWith("Stops", "editor");
	await w.archive(project, thread, true);
	await w.unsetRole(sync, session);
	await w.archive(project, thread, false);
	await w.say(thread, "Make one");
	await w.eventually("it waiting", async () => (await rowOf(thread)).held === "more");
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
	assert.equal((await rowOf(thread)).held, null);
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
	// Its old worker may still be ending: the new one starts with the next that asks it.
	await w.eventually("it waiting", async () => {
		await w.answers(thread).catch(() => undefined);
		return (await rowOf(thread)).held === "more";
	});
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

/** Every role that the agents of `session` have at `workspace` while `act` runs. */
const rolesDuring = async (workspace: WorkspaceId, session: SessionId, act: () => Promise<unknown>) => {
	const seen: (string | undefined)[] = [];
	let over = false;
	await w.as(w.by, async (ctx) => {
		const { list } = await ctx.get(ShareList, { workspace, thing: NO_THING });
		const watching = until(
			list,
			({ rows }) => {
				if (!over) seen.push(rows.find(({ party }) => party.kind === "agent" && party.session === session)?.role);
				return over;
			},
			ctx,
		);
		await act();
		over = true;
		// One more change ends the watching.
		await w.setRole(workspace, session, "viewer");
		await watching;
	});
	return seen;
};

it("never raises a thread's role where one is taken back, for a script that runs on", async () => {
	const code = `await tools.bash({ command: "sleep 6" });
		return await tools.pi__sessions__session__make({ workspace: "${sync}", name: "By Raised", shared: true })`;
	const { session } = await b.bot("Raised", [run(code), "Tried."]);
	await w.setRole(me, session, "editor");
	await w.setRole(sync, session, "viewer");
	const { session: thread } = await b.start(session, "Work");
	await w.eventually("it at work", async () => JSON.stringify(await w.entries(thread)).includes("sleep 6"));
	await takeBack(thread, sync);
	assert.equal(await w.roleOf(sync, thread), undefined);
	assert.deepEqual(await access(thread), ["Me editor"]);
	await w.answered(thread);
	assert.ok(!(await b.names(sync)).includes("By Raised"));
});

it("never raises it for a moment while all is taken back", async () => {
	const { session } = await b.bot("Moment", ["ok"]);
	await w.setRole(me, session, "editor");
	await w.setRole(sync, session, "viewer");
	const { session: thread } = await b.start(session, "Work");
	const seen = await rolesDuring(sync, thread, () => takeBack(thread));
	assert.ok(!seen.includes("editor") && seen.at(-1) === undefined, JSON.stringify(seen));
});

it("lets a role go only where the caller may, and says so", async () => {
	const { session } = await b.bot("Above", ["ok"]);
	await w.setRole(me, session, "admin");
	const { session: thread } = await b.start(session, "Work");
	await w.setRole(sync, thread, "viewer");
	// Admin from above passes None: nothing taken back there would hold.
	await takeBack(thread);
	assert.equal(await w.roleOf(sync, thread), undefined, "with what the Admin above had hidden");
	assert.equal(await w.roleOf(me, thread), undefined);
});

it("sees a place that the bot is kept out of since, at the thread's next request", async () => {
	const { session } = await b.bot("Below", ["ok", makeIn(secret, "By Below"), "Tried."]);
	await w.setRole(me, session, "editor");
	const { session: thread } = await b.start(session, "Work");
	await w.answered(thread);
	await w.setRole(secret, session, "none");
	await w.say(thread, "Make one");
	await w.eventually("it waiting", async () => (await rowOf(thread)).held === "more");
	await lower(thread);
	await w.answered(thread, 2);
	assert.ok(!(await b.names(secret)).includes("By Below"));
	assert.equal(await w.roleOf(secret, thread), undefined);
	assert.equal(await w.roleOf(me, thread), "editor", "and only there");
});

it("sees one that was archived when the thread started", async () => {
	const old = await w.project(me, "Old");
	const { session } = await b.bot("Returned", ["ok", makeIn(old, "By Returned"), "Tried."]);
	await w.setRole(me, session, "editor");
	await w.setRole(old, session, "none");
	await w.archive(me, old, true);
	const { session: thread } = await b.start(session, "Work");
	await w.answered(thread);
	await w.archive(me, old, false);
	await w.say(thread, "Make one");
	await w.eventually("it waiting", async () => (await rowOf(thread)).held === "more");
	await lower(thread);
	await w.answered(thread, 2);
	assert.ok(!(await b.names(old)).includes("By Returned"));
});

const store = <T>(act: (it: Awaited<ReturnType<typeof getStore>>, ctx: Ctx) => Promise<T>) =>
	w.asServer(async (ctx) => act(await getStore(ctx), ctx));
const getStore = (ctx: Ctx) => ctx.get(ThreadStore, {});
/** What this thread's worker asks before each request to its model. */
const check = (thread: SessionId) =>
	w.as(w.agentsOf(thread), async (ctx) => (await ctx.get(BotWork, { session: thread })).check({}, ctx));

it("takes back what a start gave before it was cut off, where the bot lost it meanwhile", async () => {
	const { id, session, project } = await b.bot("Cut", ["ok"]);
	const made = await w.session(project, "Cut off", ["ok"], false);
	const request = uuidv7();
	const start = { bot: id, chat: session, request: `${w.by.person}:${request}`, title: "Cut off", text: "Work" };
	const by = { person: w.by.person, name: "P", moves: false, at: Date.now(), session: made, done: false };
	const given = [{ workspace: sync, role: "editor" as const }];
	await store((it, ctx) => it.add({ ...start, ...by, given, missing: [], held: null, changes: 0 }, ctx));
	await w.setRole(sync, made, "editor");
	await b.resume(request);
	assert.equal(await w.roleOf(sync, made), undefined);
	assert.deepEqual((await rowOf(made)).given, []);
});

it("counts what an Admin thread set for itself as the plugin's, also on a single thing", async () => {
	const { session, thread } = await threadWith("Selfish", "admin");
	const inner = await w.project(sync, "Inner");
	const kind = "abhi.bots-test-roles.forum" as KindName;
	const thing = await w.as(w.by, async (ctx) => {
		const maker = withTicks(await ctx.get(Workspace, { workspace: inner }), "make")!;
		return (await maker.makeThing({ kind, name: "Forum", input: {} }, ctx)).thing;
	});
	const agents = w.agentsOf(thread);
	const onThing = async () =>
		w.as(w.by, async (ctx) => {
			const { list } = await ctx.get(ShareList, { workspace: inner, thing: thing as ThingId });
			const { rows } = (await until(list, () => true, ctx))!;
			return rows.some(({ party, rowHere }) => rowHere && party.kind === "agent" && party.session === thread);
		});
	await w.as(agents, async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: inner }), "share")!;
		const party = { kind: "agent", session: thread } as const;
		await share.setRole({ party, role: "admin", thing }, ctx);
		await share.setRole({ party, role: "admin" }, ctx);
	});
	await w.unsetRole(sync, thread);
	await w.unsetRole(sync, session);
	assert.equal(await w.roleOf(inner, thread), "admin");
	assert.equal(await onThing(), true);
	await w.say(thread, "Make one");
	await w.answered(thread, 2);
	assert.equal(await w.roleOf(inner, thread), undefined);
	assert.equal(await onThing(), false);
});

it("waits and says why where its bot's chat is archived, and gives up nothing by itself", async () => {
	const { session, project, thread } = await threadWith("Orphan", "admin");
	await w.archive(project, session, true);
	await w.say(thread, "Make one");
	await w.eventually("it waiting", async () => (await rowOf(thread)).held === "chat");
	assert.equal(await w.roleOf(sync, thread), "admin");
	assert.equal(await requests(thread), 1);
	await w.archive(project, session, false);
	await w.answered(thread, 2);
	assert.equal((await rowOf(thread)).held, null);
});

it("lets no thread go on whose access nothing is known of", async () => {
	const { thread } = await threadWith("Unknown", "editor");
	assert.equal(await check(thread), true);
	await store(async (it, ctx) => it.drop({ request: (await rowOf(thread)).request }, ctx));
	assert.equal(await check(thread), false);
	await w.unsetRole(sync, thread);
	assert.equal(await check(thread), true, "without a role there is nothing to know");
});

it("copies no role of another plugin, and names it", async () => {
	const { session } = await b.bot("Moderates", ["ok"]);
	const extra = Moderator.name;
	const party = { kind: "agent", session } as const;
	await w.as(w.by, async (ctx) => {
		const place = await ctx.get(Workspace, { workspace: sync });
		await withTicks(place, "make")!.makeThing(
			{ kind: "abhi.bots-test-roles.forum" as KindName, name: "F", input: {} },
			ctx,
		);
		const share = withTicks(place, "share")!;
		await share.setRole({ party, role: "viewer" }, ctx);
		await share.setRoleExtra({ party, extra, on: true }, ctx);
	});
	const { session: thread, missing } = await b.start(session, "Work");
	assert.deepEqual(
		missing.map(({ name, role }) => [name, role]),
		[[`Sync (${extra})`, "viewer"]],
	);
	assert.deepEqual(await access(thread), ["Sync viewer"]);
	const extras = await w.as(w.by, async (ctx) => {
		const { list } = await ctx.get(ShareList, { workspace: sync, thing: NO_THING });
		const { rows } = (await until(list, () => true, ctx))!;
		return rows.find((row) => row.party.kind === "agent" && row.party.session === thread)?.extras;
	});
	assert.deepEqual(extras, []);
});
