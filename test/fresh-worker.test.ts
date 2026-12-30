// A chat's fresh start on a real worker with a faux model: what the bot reads before and after, and when nothing starts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal, uuidv7 } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type EntryRecord,
	fauxAssistantMessage,
	fauxToolCall,
	LiveDoc,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import { DayEntry, FreshStarter, SaveEntry } from "../fresh-contract.ts";
import { ThreadStarter } from "../threads-contract.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";

const DAY = "2026-12-31";
const HOUR = 60 * 60_000;
let copy: string;
let server: TestServer;
let h: TestHarness;
let repository: string;
let memory: string;
before(async () => {
	copy = await pluginCopy();
	server = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, context);
});
after(async () => {
	await server.close(context);
	await rm(copy, { recursive: true, force: true });
});
beforeEach(async () => {
	repository = await botsRepository();
	memory = join(repository, "sam", "memory");
	h = await testHarness(server, { plugins: [copy], settings: "agent thing" }, context);
});
afterEach(async () => {
	await h.close(context);
	await rm(repository, { recursive: true, force: true });
});

type Asked = { day?: string; attempt?: number | null; later?: number; as?: PiRoamPrincipal };
/** Asks the chat as the server does, `later` after now. */
const ask = async ({ day = DAY, attempt = 1, later = HOUR, as = { kind: "server" } }: Asked = {}) =>
	(
		await h.host.root(
			async (ctx) =>
				(
					await ctx.get(FreshStarter, { session: h.session })
				).ask({ day, attempt, memory, now: Date.now() + later }, ctx),
			context,
			{ principal: as },
		)
	).answer;

const chat = async () => (await (await h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context))!;
const entries = async (): Promise<readonly EntryRecord[]> =>
	(await (await chat()).entries({ order: "ascending" }, 100, undefined, context)).items;
const days = async () => (await entries()).filter((entry) => DayEntry.is(entry));
const idle = async () => {
	for (let tries = 0; tries < 200; tries++) {
		const live = await (await h.harness(context)).durable.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context);
		if (live?.run === undefined) return live;
		await new Promise((settled) => setTimeout(settled, 25));
	}
	return assert.fail("never idle");
};
const say = async (text: string, answer: string) => {
	h.respond([fauxAssistantMessage(answer)]);
	await h.ask(text, context);
};
/** What the model reads with the next message, without its instructions. */
const readNext = async () => {
	let read = "";
	h.respond([
		(request) => {
			read = JSON.stringify(request.messages.filter(({ role }) => role !== "system"));
			return fauxAssistantMessage("Yes.");
		},
	]);
	await h.ask("What is next?", context);
	return read;
};
const post = async (kind: string, text: string) =>
	(await chat()).submit(
		{ type: "write", entry: { kind, data: {}, model: [{ role: "user", content: text, timestamp: Date.now() }] } },
		context,
	);

it("saves, then starts afresh in the same chat: the messages stay, and the bot reads what was open", async () => {
	await say("Plan Lisbon", "Two days, then.");
	let asked = "";
	h.respond([
		(request) => {
			asked = JSON.stringify(request.messages);
			return fauxAssistantMessage("Lisbon: book the hotel.");
		},
	]);
	assert.equal(await ask(), "started");
	assert.equal((await idle())?.runFailure, undefined);
	assert.match(asked, /Plan Lisbon[\s\S]*Save to your memory/);
	assert.deepEqual(
		(await days()).map(({ data }) => data),
		[{ day: DAY }],
	);
	assert.equal(await ask(), "done");
	assert.equal(await ask({ attempt: null }), "done");

	const read = await readNext();
	assert.match(read, /A new day[\s\S]*Lisbon: book the hotel\.[\s\S]*What is next\?/);
	assert.doesNotMatch(read, /Plan Lisbon|Two days, then|Save to your memory/);
	const kept = JSON.stringify(await entries());
	assert.match(kept, /Plan Lisbon[\s\S]*Two days, then/);
});

it("runs nothing when nothing was said since the last fresh start", async () => {
	assert.equal(await ask(), "nothing");
	assert.deepEqual(await entries(), []);
	await say("Hello", "Hi.");
	h.respond([fauxAssistantMessage("Nothing open.")]);
	await ask();
	await idle();
	// A card alone is no talk.
	await post("test.card", "The day's brief");
	const before = (await entries()).length;
	assert.equal(await ask({ day: "2027-01-01" }), "nothing");
	assert.equal((await entries()).length, before);
	assert.match(await readNext(), /The day's brief/);
});

it("waits for 30 minutes without a word", async () => {
	await say("Hello", "Hi.");
	assert.equal(await ask({ later: 29 * 60_000 }), "busy");
	h.respond([fauxAssistantMessage("Nothing open.")]);
	assert.equal(await ask({ later: 31 * 60_000 }), "started");
	await idle();
});

it("never starts while the bot answers, nor while a thread of its works", async () => {
	const release = Promise.withResolvers<void>();
	const began = Promise.withResolvers<void>();
	const slow = async () => {
		began.resolve();
		await release.promise;
		return fauxAssistantMessage("Done.");
	};
	await say("Hello", "Hi.");
	h.respond([slow]);
	const { person, name } = await owner(server, context);
	await h.host.root(
		async (ctx) =>
			(await ctx.get(ThreadStarter, { session: h.session })).start(
				{ text: "Sort", request: uuidv7(), person, name },
				ctx,
			),
		context,
		{ principal: { kind: "server" } },
	);
	await began.promise;
	assert.equal(await ask(), "busy");
	release.resolve();

	const again = Promise.withResolvers<void>();
	const answering = Promise.withResolvers<void>();
	await new Promise((settled) => setTimeout(settled, 300));
	h.respond([
		async () => {
			answering.resolve();
			await again.promise;
			return fauxAssistantMessage("There.");
		},
	]);
	const answer = h.ask("Go on", context);
	await answering.promise;
	assert.equal(await ask(), "busy");
	again.resolve();
	await answer;
	assert.deepEqual(await days(), []);
});

it("stays as it is when the memory isn't saved, or the bot says so, or the model fails; then tries again", async () => {
	await say("Hello", "Hi.");
	await writeFile(join(memory, "tea.md"), "Changed, not committed.\n");
	h.respond([fauxAssistantMessage("Nothing open.")]);
	assert.equal(await ask(), "started");
	await idle();
	assert.equal(await ask({ attempt: null }), "ended");

	execFileSync("git", ["checkout", "--", "."], { cwd: memory });
	h.respond([fauxAssistantMessage("Not saved: the index is too long.")]);
	assert.equal(await ask({ attempt: 2 }), "started");
	await idle();
	assert.equal(await ask({ attempt: null }), "ended");

	h.respond([fauxAssistantMessage("", { stopReason: "error", errorMessage: "Limit reached" })]);
	assert.equal(await ask({ attempt: 3 }), "started");
	assert.equal((await idle())?.runFailure?.reason, "model_error");
	assert.deepEqual(await days(), []);

	h.respond([fauxAssistantMessage("Nothing open.")]);
	assert.equal(await ask({ attempt: 4 }), "started");
	await idle();
	assert.equal((await days()).length, 1);
});

it("leaves the chat as it is when the person writes while the bot saves", async () => {
	await say("Hello", "Hi.");
	const release = Promise.withResolvers<void>();
	const began = Promise.withResolvers<void>();
	h.respond([
		async () => {
			began.resolve();
			await release.promise;
			return fauxAssistantMessage("Nothing open.");
		},
		fauxAssistantMessage("Good morning."),
	]);
	await ask();
	await began.promise;
	const early = h.ask("Up early", context);
	await new Promise((settled) => setTimeout(settled, 200));
	release.resolve();
	assert.equal((await early).status, "done");
	await idle();
	assert.deepEqual(await days(), []);
	assert.match(await readNext(), /Hello[\s\S]*Up early/);
});

it("carries over what was posted since the last answer, such as the brief", async () => {
	await post("test.card", "An old card");
	await say("Hello", "Hi.");
	await post("test.card", "Today: 20 pages");
	h.respond([fauxAssistantMessage("Nothing open.")]);
	await ask();
	await idle();
	const read = await readNext();
	assert.match(read, /Posted here[\s\S]*Today: 20 pages/);
	assert.doesNotMatch(read, /An old card/);
});

it("goes on after a restart in the middle, and starts one day once", async () => {
	await say("Hello", "Hi.");
	const began = Promise.withResolvers<void>();
	h.respond([
		async (_request, options) => {
			began.resolve();
			await new Promise((stopped) => options?.signal?.addEventListener("abort", stopped));
			return fauxAssistantMessage("Cut off.", { stopReason: "aborted" });
		},
	]);
	await ask();
	await began.promise;
	h.respond([fauxAssistantMessage("Nothing open."), fauxAssistantMessage("Nothing open.")]);
	await h.restart(context);
	assert.equal(await ask(), "busy");
	await idle();
	assert.equal(await ask(), "done");
	assert.equal((await days()).length, 1);
	assert.equal((await entries()).filter(({ kind }) => kind === SaveEntry.kind).length, 1);
});

it("waits while a question to the person is open", async () => {
	const code = `return await tools.pi__things__workspace__ask({ question: "Which hotel?" })`;
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage("I asked."),
	]);
	await h.ask("Book it", context);
	assert.deepEqual(
		h.results().map(({ isError }) => isError),
		[false],
	);
	assert.equal(await ask(), "busy");
});

it("is sent as the plugin's own, by the server alone", async () => {
	await say("Hello", "Hi.");
	h.respond([fauxAssistantMessage("Nothing open.")]);
	await ask();
	await idle();
	assert.equal(inputAuthor((await entries()).find(({ kind }) => kind === SaveEntry.kind))?.kind, "plugin");
	await assert.rejects(ask({ as: await owner(server, context) }), /server alone/);
});
