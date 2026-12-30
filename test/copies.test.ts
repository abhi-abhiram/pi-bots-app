// A bot's copies on a whole Pi without a page: each works in a session of its own, which closes once its result is in
// the chat it was asked in, and stays open in every other case.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import { callAnswer, person } from "@earendil-works/pi-roam/v1/testing";
import { Copies, CopyEntry, CopyNoteEntry, CopyResultEntry, CopyWork } from "../copies-contract.ts";
import { type BotsWorld, botsWorld } from "./world.ts";

let w: BotsWorld;
before(async () => {
	w = await botsWorld();
});
after(() => w.close());

const finish = (result: string, remember?: string) =>
	callAnswer("finish_task", { result, ...(remember === undefined ? {} : { remember }) });
/** An answer that first waits for file `name` in the repository. */
const waitFor = (name: string) =>
	callAnswer("bash", { command: `until [ -e "${join(w.repository, name)}" ]; do sleep 0.1; done` });
const release = (name: string) => writeFile(join(w.repository, name), "");
const text = async (session: Parameters<BotsWorld["entries"]>[0]) => JSON.stringify(await w.entries(session));
const results = async (session: Parameters<BotsWorld["entries"]>[0]) =>
	(await w.entries(session)).filter((entry) => CopyResultEntry.is(entry)).map(({ data }) => data.result);

it("does a task in a session of its own, puts the result in the chat, and closes", async () => {
	const ada = await w.bot("Ada", [waitFor("ada-go"), finish("Three books: A, B, C.", "Likes books on sleep.")]);
	const chat = await w.session("Some project", ["Unused."]);
	const id = await w.ask("ada", chat, "  find three good books on sleep ");
	const copy = await w.reaches(id, "working");
	const made = await w.as(w.by, async (ctx) => (await ctx.get(Workspace, { workspace: copy })).info.value);
	assert.ok(made.present);
	assert.equal(made.name, "Ada: find three good books on sleep");
	assert.equal(made.private, true);
	const read = await text(copy);
	assert.match(read, /You are a copy of the bot/);
	assert.match(read, /Ada's memory/, "it knows what the bot knows");
	assert.equal((await w.entries(chat)).filter((entry) => CopyEntry.is(entry)).length, 1);
	await release("ada-go");
	await w.reaches(id, "done");
	assert.deepEqual(await results(chat), ["Three books: A, B, C."]);
	assert.equal(await w.archived(copy), true);
	assert.match(await text(ada.session), /Likes books on sleep/, "the bot is told what to remember");
	assert.equal((await w.entries(ada.session)).filter((entry) => CopyNoteEntry.is(entry)).length, 1);
	for (const each of [chat, ada.session])
		assert.equal((await w.entries(each)).filter(({ kind }) => kind === "pi.assistant").length, 0, "no run");

	// Asked again with the same id, nothing more happens.
	await w.ask("ada", chat, "find three good books on sleep", id);
	assert.equal((await w.entries(chat)).filter((entry) => CopyEntry.is(entry)).length, 1);

	// Restored, it is there with all it said.
	await w.archive(copy, false);
	assert.match(await text(copy), /find three good books on sleep/);
});

it("stays open with a question, and closes once it is answered and done", async () => {
	const bea = await w.bot("Bea", ["Fiction too?", finish("Two novels.")]);
	const id = await w.ask("bea", bea.session, "Find books");
	const copy = await w.reaches(id, "asks");
	assert.equal(await w.archived(copy), false);
	assert.deepEqual(await results(bea.session), []);
	await w.say(copy, "Yes");
	await w.reaches(id, "done");
	assert.deepEqual(await results(bea.session), ["Two novels."]);
	assert.equal(await w.archived(copy), true);
});

it("stays open when it is stopped, and is closed when a person archives it", async () => {
	const cleo = await w.bot("Cleo", [waitFor("never")]);
	const id = await w.ask("cleo", cleo.session, "Wait");
	const copy = await w.reaches(id, "working");
	await w.eventually("its call", async () => /never/.test(await text(copy)));
	await w.stop(copy);
	await w.reaches(id, "stopped");
	assert.equal(await w.archived(copy), false);
	await w.archive(copy, true);
	await w.reaches(id, "closed");
	assert.deepEqual(await results(cleo.session), []);
});

it("stays open when it fails", async () => {
	const dan = await w.bot("Dan", null);
	const id = await w.ask("dan", dan.session, "Try");
	assert.equal(await w.archived(await w.reaches(id, "failed")), false);
});

it("lets two work at once and starts the third by itself; the number can be changed", async () => {
	const firstTwo = `cd "${w.repository}"; if mkdir e-1 2>/dev/null || mkdir e-2 2>/dev/null; then until [ -e e-go ]; do sleep 0.1; done; fi`;
	const eve = await w.bot("Eve", [callAnswer("bash", { command: firstTwo }), finish("Done.")]);
	const ids: string[] = [];
	for (const task of ["One", "Two", "Three"]) ids.push(await w.ask("eve", eve.session, task));
	await w.reaches(ids[0]!, "working");
	await w.reaches(ids[1]!, "working");
	await w.eventually("both at it", async () => existsSync(join(w.repository, "e-2")));
	assert.equal((await w.copies()).find(({ id }) => id === ids[2])?.state, "waiting");
	await w.as(w.by, async (ctx) => (await ctx.get(Copies, {})).setAtOnce({ atOnce: 3 }, ctx));
	await w.reaches(ids[2]!, "done");
	await release("e-go");
	await w.reaches(ids[0]!, "done");
	await w.reaches(ids[1]!, "done");
	assert.equal((await results(eve.session)).length, 3);
	await w.as(w.by, async (ctx) => (await ctx.get(Copies, {})).setAtOnce({ atOnce: 2 }, ctx));
});

it("goes on after a restart of the server", async () => {
	const fay = await w.bot("Fay", [waitFor("fay-go"), finish("Done after all.")]);
	const id = await w.ask("fay", fay.session, "Take long");
	const copy = await w.reaches(id, "working");
	await w.eventually("its call", async () => /fay-go/.test(await text(copy)));
	await w.restart();
	assert.equal((await w.copies()).find((each) => each.id === id)?.session, copy);
	await release("fay-go");
	await w.reaches(id, "done");
	assert.deepEqual(await results(fay.session), ["Done after all."]);
	assert.equal(await w.archived(copy), true);
});

it("starts none from a copy, for a stranger, or for a bot that isn't there", async () => {
	const gus = await w.bot("Gus", ["Which one?"]);
	const id = await w.ask("gus", gus.session, "Ask me");
	const copy = await w.reaches(id, "asks");
	await assert.rejects(w.ask("gus", copy, "Another"), /starts no copy/);
	await assert.rejects(w.ask("nobody", gus.session, "Go"), /no such bot/);
	const ann = await person(w.server, { name: "Ann", in: [gus.session], role: "editor" }, context);
	await assert.rejects(w.ask("gus", gus.session, "Go", undefined, ann));
	// Nor does a session that is no copy hand anything in.
	await assert.rejects(
		w.as({ kind: "worker", session: gus.session }, async (ctx) =>
			(await ctx.get(CopyWork, { session: gus.session })).finish({ result: "x" }, ctx),
		),
	);
});

it("hands work to a project's session that is there, but can't open one where only its bot has a role", async () => {
	const project = await w.project("Webshop");
	const worker = await w.session("Fix login", ["On it."], { place: project, shared: true });
	const script = (code: string) => callAnswer("codemode", { code });
	const hal = await w.bot("Hal", [
		script(
			`return await tools.pi__sessions__session__make({ workspace: "${project}", name: "Made by a copy", shared: true })`,
		),
		script(
			`return await tools.pi__agent_to_agent__messages__send({ session: "${worker}", message: "Fix the login" })`,
		),
		finish("Handed to “Fix login” in Webshop."),
	]);
	await w.giveAdmin(project, hal.session);
	const id = await w.ask("hal", hal.session, "Fix the login of the webshop");
	await w.reaches(id, "done");
	const copy = (await w.copies()).find((each) => each.id === id)!.session!;
	await w.archive(copy, false);
	assert.match(await text(copy), /no place you have a role in/);
	assert.deepEqual(await w.names(project), ["Fix login"]);
	await w.eventually("the work there", async () => /Fix the login[\s\S]*On it\./.test(await text(worker)));
	assert.deepEqual(await results(hal.session), ["Handed to “Fix login” in Webshop."]);
});
