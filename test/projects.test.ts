// The bots' projects on a real server: a new bot made in one, and a bot from before moved into one, which first names what
// its chat would lose.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type KindName,
	type SessionId,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { makeFolder } from "../folder.ts";
import { ProjectStore } from "../projects-server.ts";
import { BotStore } from "../server.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";
import { testWorld, type World } from "./world.ts";

let w: World;
let copy: string;
let repository: string;
let me: WorkspaceId;
before(async () => {
	repository = await botsRepository();
	copy = await pluginCopy();
	w = await testWorld([copy]);
	me = await w.project(w.pi, "Me");
});
after(async () => {
	await w.close();
	await rm(copy, { recursive: true, force: true });
	await rm(repository, { recursive: true, force: true });
});

const names = async (place: WorkspaceId) => (await w.children(place)).map(({ name }) => name).sort();
const homes = () => w.asServer(async (ctx) => (await ctx.get(ProjectStore, {})).homes.value);
const losses = (session: SessionId) => w.as(w.by, async (ctx) => (await ctx.get(Bots, {})).losses({ session }, ctx));
/** `anyway`: whatever it loses, as the dialog showed it. */
const move = async (session: SessionId, anyway = false) => {
	const accepts = anyway ? await losses(session) : null;
	return w.as(w.by, async (ctx) => (await ctx.get(Bots, {})).toProject({ session, accepts }, ctx));
};
/** A bot as they were made before: its chat in `place`, with a login of that place. */
const oldBot = async (name: string, place: WorkspaceId, shared = false) => {
	const id = `${name.toLowerCase()}-${uuidv7().slice(-6)}`;
	await makeFolder(id, name);
	const session = await w.session(place, name, ["Still here."], shared);
	await w.asServer(async (ctx) => (await ctx.get(BotStore, {})).set({ id, session }, ctx));
	return { id, session };
};

/** Whether `who` still gets in at `workspace`. */
const sees = (who: PagePerson, workspace: WorkspaceId) =>
	w.as(who, async (ctx) => (await ctx.get(Workspace, { workspace })).info.value.present).catch(() => false);

let opened: { session: SessionId; ann: PagePerson; bea: PagePerson };
it("names who loses the chat, where no project of bots is there yet", async () => {
	const ann = await person(w.server, { name: "Ann", in: [w.pi], role: "viewer" }, context);
	const { session } = await oldBot("Open", w.pi, true);
	const bea = await person(w.server, { name: "Bea", in: [session], role: "viewer" }, context);
	assert.equal(await sees(ann, session), true);
	assert.deepEqual((await losses(session)).names, ["Ann"], "and not Bea, who has a role in the chat itself");
	assert.equal((await move(session)).kind, "loses");
	opened = { session, ann, bea };
});

it("names what a chat would lose and makes, stores and moves nothing until told to go on", async () => {
	const { id, session } = await oldBot("Loser", me);
	const top = await names(w.pi);
	const { names: lost, unseen } = await losses(session);
	assert.match(lost.join(), /^Login \d+$/, "by name");
	assert.equal(unseen, 0);
	assert.deepEqual(await move(session), { kind: "loses", names: lost, unseen: 0, uses: 0 });
	assert.deepEqual(await names(w.pi), top, "no project was made");
	assert.deepEqual(await homes(), []);
	assert.equal((await w.info(session)).parent, me);

	const moved = await move(session, true);
	assert.ok(moved.kind === "moved");
	assert.deepEqual(await homes(), [{ bot: id, project: moved.project }]);
	const chat = await w.info(session);
	const project = await w.info(moved.project);
	const root = await w.info(project.parent!);
	assert.deepEqual([chat.parent, chat.private], [moved.project, true]);
	assert.deepEqual([project.name, project.private], ["Loser", true]);
	assert.deepEqual([root.name, root.parent, root.private], ["Bots", w.pi, true]);
	assert.equal(await w.roleOf(moved.project, session), "admin");
	assert.deepEqual(await move(session), moved, "asked again, it is there already");
	assert.deepEqual(await losses(session), { names: [], unseen: 0, uses: 0 });
});

it("names them where that project is there, and it is as it said", async () => {
	const { session, ann, bea } = opened;
	assert.deepEqual((await losses(session)).names, ["Ann"]);
	assert.equal((await move(session, true)).kind, "moved");
	assert.equal(await sees(ann, session), false);
	assert.equal(await sees(bea, session), true);
});

it("can be moved back with Pi Roam's own Move, and opened again as the README says", async () => {
	const place = await w.project(w.pi, "Before");
	const cleo = await person(w.server, { name: "Cleo", in: [place], role: "viewer" }, context);
	const { session } = await oldBot("Returns", place, true);
	const moved = await move(session, true);
	assert.ok(moved.kind === "moved");
	await w.as(w.by, async (ctx) => {
		const from = withTicks(await ctx.get(Workspace, { workspace: moved.project }), "move")!;
		await from.moveWorkspace({ workspace: session, to: place }, ctx);
	});
	assert.equal(await sees(cleo, session), false, "it stays Private");
	await w.unsetRole(moved.project, session);
	await w.as(w.by, async (ctx) =>
		withTicks(await ctx.get(Workspace, { workspace: session }), "share")!.setPrivate({ private: false }, ctx),
	);
	assert.equal(await sees(cleo, session), true);
});

it("names a setting of its place that another one takes the place of", async () => {
	const place = await w.project(w.pi, "Settings");
	await w.as(w.by, async (ctx) => {
		const maker = withTicks(await ctx.get(Workspace, { workspace: place }), "make")!;
		await maker.makeThing(
			{ kind: "pi.agent-to-agent.messages" as KindName, name: "Our network", input: { disabled: [] } },
			ctx,
		);
	});
	const { session } = await oldBot("Networked", place);
	assert.ok((await losses(session)).names.includes("Our network"));
});

it("counts the group roles that go, and names what it came to lose since it was asked", async () => {
	const place = await w.project(w.pi, "Grouped");
	const { session } = await oldBot("Grouping", place);
	const shown = await losses(session);
	await w.as(w.by, async (ctx) => {
		const group = await withTicks(await ctx.get(Workspace, { workspace: place }), "share")!.makeGroup(
			{ name: "Crew" },
			ctx,
		);
		const share = withTicks(await ctx.get(Workspace, { workspace: session }), "share")!;
		await share.setRole({ party: { kind: "group", group }, role: "viewer" }, ctx);
	});
	assert.equal((await losses(session)).uses, 1);
	const accepts = shown;
	const answer = await w.as(w.by, async (ctx) => (await ctx.get(Bots, {})).toProject({ session, accepts }, ctx));
	assert.equal(answer.kind, "loses");
	assert.equal((await w.info(session)).parent, place, "not moved");
});

it("takes no project of the person's own in Bots for the bot's", async () => {
	const { session: other } = await oldBot("First", w.pi);
	const first = await move(other, true);
	assert.ok(first.kind === "moved");
	const root = (await w.info(first.project)).parent!;
	const theirs = await w.project(root, "Shared stuff");
	const { session } = await oldBot("Inside", theirs);
	const moved = await move(session, true);
	assert.ok(moved.kind === "moved");
	assert.notEqual(moved.project, theirs);
	assert.equal(await w.roleOf(theirs, session), undefined);
	// Nor an empty one that has the bot's name.
	const empty = await w.project(root, "Namesake");
	const { session: named } = await oldBot("Namesake", w.pi);
	const apart = await move(named, true);
	assert.ok(apart.kind === "moved");
	assert.notEqual(apart.project, empty);
});

it("moves a chat that loses nothing at once, with what was said in it, to a project beside the others", async () => {
	const { session } = await oldBot("Mover", w.pi);
	await w.say(session, "Hello?");
	await w.answered(session);
	assert.deepEqual(await losses(session), { names: [], unseen: 0, uses: 0 });
	const moved = await move(session);
	assert.ok(moved.kind === "moved");
	assert.match(JSON.stringify(await w.entries(session)), /Hello\?[\s\S]*Still here/);
	assert.equal((await names(w.pi)).filter((name) => name === "Bots").length, 1);
	const root = (await w.info(moved.project)).parent!;
	assert.deepEqual(
		(await names(root)).filter((name) => /^(Loser|Mover)$/.test(name)),
		["Loser", "Mover"],
	);
});

it("makes a new bot in a project of its own, the same one when its chat was archived", async () => {
	const model = await w.model(w.pi, ["Hi."]);
	const make = () => w.as(w.by, async (ctx) => (await ctx.get(Bots, {})).make({ name: "Newton", model }, ctx));
	const { session } = await make();
	const project = (await w.info(session)).parent!;
	assert.equal((await w.info(project)).name, "Newton");
	assert.equal((await w.info((await w.info(project)).parent!)).name, "Bots");
	assert.equal(await w.roleOf(project, session), "admin");
	await assert.rejects(make(), /is there/);
	await w.archive(project, session, true);
	const again = await make();
	assert.notEqual(again.session, session);
	assert.equal((await w.info(again.session)).parent, project);
	assert.equal((await homes()).filter(({ bot }) => bot === "newton").length, 1);
});

it("leaves one project, and none empty, of a move the server was stopped in, once it is asked again", async () => {
	const { project: other } = (await homes())[0]!;
	const root = (await w.info(other)).parent!;
	for (const ms of [0, 5, 15, 30, 60, 120]) {
		const name = `Cut${ms}`;
		const { id, session } = await oldBot(name, w.pi);
		const cut = move(session).catch(() => undefined);
		await new Promise((settled) => setTimeout(settled, ms));
		await w.restart();
		await cut;
		const moved = await move(session);
		assert.ok(moved.kind === "moved");
		assert.equal((await names(root)).filter((each) => each === name).length, 1, `${ms} ms`);
		assert.equal((await w.info(session)).parent, moved.project);
		assert.equal(await w.roleOf(moved.project, session), "admin");
		assert.ok((await homes()).some((home) => home.bot === id && home.project === moved.project));
	}
});

it("makes one project when asked twice at once", async () => {
	const { session } = await oldBot("Twice", w.pi);
	const [one, two] = await Promise.all([move(session), move(session)]);
	assert.deepEqual(one, two);
	const root = (await w.info((await homes())[0]!.project)).parent!;
	assert.equal((await names(root)).filter((name) => name === "Twice").length, 1);
});

it("is for owners, and for bots' chats", async () => {
	const { session } = await oldBot("Mine", w.pi);
	const ann = await person(w.server, { name: "Ann", in: [session], role: "admin" }, context);
	await assert.rejects(w.as(ann, async (ctx) => (await ctx.get(Bots, {})).toProject({ session, accepts: null }, ctx)));
	const none = await w.session(w.pi, "No bot", ["ok"]);
	await assert.rejects(move(none), /no bot's chat/);
});
