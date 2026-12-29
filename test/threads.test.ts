// A bot's threads on a real worker with a faux model: started while the main chat answers, reported to it, refused where
// the agents may not start subagents or the asker may not reach them, and going on after a restart.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { after, afterEach, before, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId, conversationKey, INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { type EntryRecord, fauxAssistantMessage, ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";
import { Bots } from "../contract.ts";
import { ThreadEntry, ThreadResultEntry, ThreadSearch, ThreadStarter } from "../threads-contract.ts";
import { Anchor, delivery } from "../threads-worker.ts";
import { pluginCopy } from "./plugin-copy.ts";

let copy: string;
let server: TestServer;
let h: TestHarness;
before(async () => {
	copy = await pluginCopy();
	server = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, context);
});
after(async () => {
	await server.close(context);
	await rm(copy, { recursive: true, force: true });
});
beforeEach(async () => {
	h = await testHarness(server, { plugins: [copy], settings: "agent thing" }, context);
});
afterEach(() => h.close(context));

/** Starts one on the harness's own worker, as the server does: through the server's host, a second worker would start. */
const start = async (
	text: string,
	{ as = { kind: "server" }, request = uuidv7() }: { as?: PiRoamPrincipal; request?: string } = {},
) => {
	const { person, name } = await owner(server, context);
	return h.host.root(
		async (ctx) => (await ctx.get(ThreadStarter, { session: h.session })).start({ text, request, person, name }, ctx),
		context,
		{ principal: as },
	);
};

const entries = async (conversation?: ConversationKey): Promise<readonly EntryRecord[]> => {
	const { durable } = await h.harness(context);
	const root = (await durable.conversation(
		conversation === undefined ? ROOT_CONVERSATION_ID : conversationId(conversation),
		context,
	))!;
	return (await root.entries({ order: "ascending" }, 100, undefined, context)).items;
};

const eventually = async (what: string, holds: () => Promise<boolean>) => {
	for (let tries = 0; tries < 200; tries++) {
		if (await holds()) return;
		await new Promise((settled) => setTimeout(settled, 50));
	}
	assert.fail(`never: ${what}`);
};

const within = <T>(work: Promise<T>, ms: number): Promise<T> =>
	Promise.race([work, new Promise<never>((_, fail) => setTimeout(() => fail(new Error(`not in ${ms} ms`)), ms))]);

/** Its kind is all that making one reads. */
const deliverForTest = delivery({} as never);

const gate = () => Promise.withResolvers<void>();

it("runs a thread to its end while the main chat is still answering, then tells the main chat", async () => {
	const began = gate();
	const release = gate();
	h.respond([
		async () => {
			began.resolve();
			await release.promise;
			return fauxAssistantMessage("Main done.");
		},
		fauxAssistantMessage("Six sorted."),
	]);
	const main = h.ask("Long question", context);
	await began.promise;
	const { conversation, title } = await start("  Tidy the\nlist ");
	assert.equal(title, "Tidy the list");
	await eventually("the thread's answer", async () =>
		(await entries(conversation)).some(({ kind }) => kind === "pi.assistant"),
	);
	assert.equal(
		(await entries()).some(({ kind }) => kind === "pi.assistant"),
		false,
	);
	release.resolve();
	assert.equal((await main).status, "done");
	await eventually("the report", async () => (await entries()).some((entry) => ThreadResultEntry.is(entry)));
	const card = (await entries()).find((entry) => ThreadEntry.is(entry));
	assert.deepEqual(card?.data, { conversation, title });

	// The report starts no run, and the bot reads it with the person's next message.
	assert.equal((await entries()).filter(({ kind }) => kind === "pi.assistant").length, 1);
	let read = "";
	h.respond([
		(request) => {
			read = JSON.stringify(request.messages);
			return fauxAssistantMessage("Yes.");
		},
	]);
	await h.ask("Is it done?", context);
	assert.match(read, /Six sorted\./);
});

it("names two threads of the same words apart", async () => {
	h.respond([fauxAssistantMessage("One."), fauxAssistantMessage("Two.")]);
	const titles = [(await start("Same")).title, (await start("Same")).title];
	assert.deepEqual(titles, ["Same", "Same (2)"]);
});

/** The threads that were started: each one's first messages, and the main chat's cards. */
const started = async (text: string) => {
	const cards = (await entries()).flatMap((entry) => (ThreadEntry.is(entry) ? [entry.data.conversation] : []));
	const { durable } = await h.harness(context);
	const live = await durable.commit(async (tx) => {
		const found = [];
		for (const status of ["pending", "running", "completing"] as const)
			found.push(...(await tx.scanTasks({ kind: Anchor.definition.name, status }, 50)).items);
		return found.length;
	}, context);
	const page = await durable.commit((tx) => tx.scanConversations({}, 50), context);
	let asked = 0;
	for (const { id } of page.items)
		if (id !== ROOT_CONVERSATION_ID)
			asked += (await entries(conversationKey(id))).filter(
				({ kind, model }) => kind === INPUT_ENTRY && JSON.stringify(model).includes(text),
			).length;
	return { cards: cards.length, asked, live };
};

it("makes one thread of one request, however often it is asked", async () => {
	h.respond([fauxAssistantMessage("One."), fauxAssistantMessage("Another.")]);
	const request = "r1";
	const made = await Promise.all([start("Same", { request }), start("Same", { request })]);
	made.push(await start("Same", { request }));
	assert.equal(new Set(made.map(({ conversation }) => conversation)).size, 1);
	await eventually("its answer", async () => (await told()).length === 1);
	const { cards, asked } = await started("Same");
	assert.deepEqual({ cards, asked }, { cards: 1, asked: 1 });
});

it("makes one whole thread of a start cut off at any moment by a restart, once it is asked again", async () => {
	for (const ms of [0, 1, 2, 3, 5, 8, 12, 20, 30]) {
		const text = `Cut after ${ms}.`;
		h.respond(Array.from({ length: 4 }, () => fauxAssistantMessage("Done.")));
		const cut = start(text, { request: text }).catch(() => undefined);
		await new Promise((settled) => setTimeout(settled, ms));
		await h.restart(context);
		await cut;
		const { conversation } = await within(start(text, { request: text }), 10_000);
		await eventually(`the answer, ${ms} ms`, async () =>
			(await entries(conversation)).some(({ kind }) => kind === "pi.assistant"),
		);
		const cards = (await entries()).filter((e) => ThreadEntry.is(e) && e.data.title.startsWith(text));
		assert.equal(cards.length, 1, text);
		assert.equal((await started(text)).asked, 1, text);
	}
});

/** A start cut off before its thread was registered, as its one commit leaves it. */
const cutOff = async (text: string) => {
	const { durable } = await h.harness(context);
	return durable.commit(async (tx) => {
		const anchor = await tx.createTask(Anchor, null, {
			ownership: { kind: "conversation" },
			conversationId: ROOT_CONVERSATION_ID,
			background: true,
		});
		const ownership = { ownership: { kind: "task", taskId: anchor } } as const;
		const { id: thread } = await tx.createConversation(ownership);
		await tx.createTask(deliverForTest, { thread, title: text, text, person: "p", name: "P" }, ownership);
		return conversationKey(thread);
	}, context);
};

it("clears away a thread that was never registered when a worker starts", async () => {
	await cutOff("Lost");
	assert.equal((await started("Lost")).live, 1);
	await h.restart(context);
	await eventually("it cleared", async () => (await started("Lost")).live === 0);
	assert.deepEqual(await started("Lost"), { cards: 0, asked: 0, live: 0 });
});

it("sends a thread's text and card by itself when its start was cut off after registering it", async () => {
	h.respond([fauxAssistantMessage("Done.")]);
	const conversation = await cutOff("Kept");
	const open = await h.harness(context);
	await open.ready(context);
	const agent = withTicks(open.objects!.agent, "spawn")!;
	await h.host.root((ctx) => agent.addAgent({ conversation, name: "Kept" }, ctx), context);
	await h.restart(context);
	await eventually("its answer", async () => JSON.stringify(await entries(conversation)).includes("Done."));
	await eventually("its card", async () => (await started("Kept")).cards === 1);
	assert.equal((await started("Kept")).asked, 1);
});

it("goes on with a thread after its worker restarts", async () => {
	const began = gate();
	h.respond([
		async (_request, options) => {
			began.resolve();
			await new Promise((stopped) => options?.signal?.addEventListener("abort", stopped));
			return fauxAssistantMessage("Cut off.", { stopReason: "aborted" });
		},
	]);
	const { conversation } = await start("Work");
	await began.promise;
	h.respond([fauxAssistantMessage("After the restart.")]);
	await h.restart(context);
	await eventually("the answer", async () =>
		JSON.stringify(await entries(conversation)).includes("After the restart."),
	);
	await eventually("one report", async () => (await entries()).filter((e) => ThreadResultEntry.is(e)).length === 1);
});

/** What the main chat's bot is told of threads, in order. */
const told = async () =>
	(await entries()).filter((entry) => ThreadResultEntry.is(entry)).map(({ model }) => JSON.stringify(model));

it("never cuts a title inside a character", async () => {
	h.respond([fauxAssistantMessage("One.")]);
	// The emoji's halves are the 59th and 60th of a title's 60.
	const { conversation, title } = await within(start(`${"x".repeat(58)}😀 and more`), 5_000);
	assert.equal(title, `${"x".repeat(58)}…`);
	await eventually("its answer", async () => JSON.stringify(await entries(conversation)).includes("One."));
});

it("tells the main chat once that a thread failed, also after a restart", async () => {
	h.respond([fauxAssistantMessage("", { stopReason: "error", errorMessage: "Bad key" })]);
	await start("Work");
	await eventually("the failure", async () => (await told()).length === 1);
	assert.match((await told())[0]!, /“Work” failed \(model_error: Bad key\)/);
	await h.restart(context);
	await (await h.harness(context)).ready(context);
	await new Promise((settled) => setTimeout(settled, 300));
	assert.equal((await told()).length, 1);
});

it("tells the main chat that a thread was stopped", async () => {
	const began = gate();
	h.respond([
		async (_request, options) => {
			began.resolve();
			await new Promise((stopped) => options?.signal?.addEventListener("abort", stopped));
			return fauxAssistantMessage("Cut off.", { stopReason: "aborted" });
		},
	]);
	const { conversation } = await start("Work");
	await began.promise;
	const { durable } = await h.harness(context);
	await (await durable.conversation(conversationId(conversation), context))!.abort(context);
	await eventually("the stop", async () => (await told()).length === 1);
	assert.match((await told())[0]!, /“Work” was stopped/);
});

/** What the model was asked with, without its instructions. */
const read = (request: { readonly messages: readonly { readonly role: string }[] }) =>
	JSON.stringify(request.messages.filter(({ role }) => role !== "system"));
const say = async (text: string, answer: string) => {
	h.respond([fauxAssistantMessage(answer)]);
	await h.ask(text, context);
};
it("gives a thread the last messages of the chat as background, apart from its task and title", async () => {
	for (let n = 1; n <= 4; n++) await say(`Question ${n}`, `Answer ${n} ${"y".repeat(n === 4 ? 5_000 : 1)}`);
	let asked = "";
	h.respond([
		(request) => {
			asked = read(request);
			return fauxAssistantMessage("Done.");
		},
	]);
	const { title } = await start("Do that one");
	await eventually("its request", async () => asked !== "");
	assert.equal(title, "Do that one");
	assert.match(
		asked,
		/Background[\s\S]*not your task[\s\S]*Person: Question 2[\s\S]*You: Answer 4[\s\S]*\(cut\)[\s\S]*Do that one/,
	);
	assert.doesNotMatch(asked, /Question 1/);
	assert.ok(asked.length < 11_000);
	const card = (await entries()).find((entry) => ThreadEntry.is(entry));
	assert.doesNotMatch(JSON.stringify(card), /Question/);
});

it("finds nothing, rather than fail, for a search without a word", async () => {
	h.respond([fauxAssistantMessage("Done.")]);
	await start("Work");
	for (const query of ['"', ' "" ', "?", "…"]) {
		const found = await h.host.root(
			async (ctx) => withTicks(await ctx.get(ThreadSearch, { session: h.session }), "read")!.search({ query }, ctx),
			context,
			{ principal: { kind: "server" } },
		);
		assert.deepEqual(found, { hits: [], titlesOnly: false }, query);
	}
});

it("starts none where subagents are switched off", async () => {
	const by = await owner(server, context);
	await server.host.root(
		async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: h.workspace }), "make")!;
			await place.makeThing({ kind: SubagentToolsKind.name, name: "Off", input: { enabled: false } }, ctx);
		},
		context,
		{ principal: by },
	);
	await assert.rejects(start("Work"), /subagents|switched off/i);
	assert.deepEqual(await entries(), []);
});

it("lets only the server start one, and the owner only in a bot's chat", async () => {
	const by = await owner(server, context);
	await assert.rejects(start("x", { as: by }), /through the server/);
	await assert.rejects(
		server.host.root(
			async (ctx) => (await ctx.get(Bots, {})).startThread({ session: h.session, text: "x", request: "x" }, ctx),
			context,
			{ principal: by },
		),
		/no bot's chat/,
	);
});
