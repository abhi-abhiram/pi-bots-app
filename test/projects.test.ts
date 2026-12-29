// The bots' projects on a real server: a new bot made in one, and a bot from before moved into one, which first names what
// its chat would lose.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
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
const move = (session: SessionId, anyway = false) =>
	w.as(w.by, async (ctx) => (await ctx.get(Bots, {})).toProject({ session, anyway }, ctx));
/** A bot as they were made before: its chat in `place`, with a login of that place. */
const oldBot = async (name: string, place: WorkspaceId) => {
	const id = `${name.toLowerCase()}-${uuidv7().slice(-6)}`;
	await makeFolder(id, name);
	const session = await w.session(place, name, ["Still here."], false);
	await w.asServer(async (ctx) => (await ctx.get(BotStore, {})).set({ id, session }, ctx));
	return { id, session };
};

it("names what a chat would lose and makes, stores and moves nothing until told to go on", async () => {
	const { id, session } = await oldBot("Loser", me);
	const top = await names(w.pi);
	const { names: lost, unseen } = await losses(session);
	assert.match(lost.join(), /^Login \d+$/, "by name");
	assert.equal(unseen, 0);
	assert.deepEqual(await move(session), { kind: "loses", names: lost, unseen: 0 });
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
	assert.deepEqual(await losses(session), { names: [], unseen: 0 });
});

it("moves a chat that loses nothing at once, with what was said in it, to a project beside the others", async () => {
	const { session } = await oldBot("Mover", w.pi);
	await w.say(session, "Hello?");
	await w.answered(session);
	assert.deepEqual(await losses(session), { names: [], unseen: 0 });
	const moved = await move(session);
	assert.ok(moved.kind === "moved");
	assert.match(JSON.stringify(await w.entries(session)), /Hello\?[\s\S]*Still here/);
	assert.equal((await names(w.pi)).filter((name) => name === "Bots").length, 1);
	const root = (await w.info(moved.project)).parent!;
	assert.deepEqual(await names(root), ["Loser", "Mover"]);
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
	await assert.rejects(w.as(ann, async (ctx) => (await ctx.get(Bots, {})).toProject({ session, anyway: true }, ctx)));
	const none = await w.session(w.pi, "No bot", ["ok"]);
	await assert.rejects(move(none), /no bot's chat/);
});
