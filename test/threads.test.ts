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
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	INPUT_ENTRY,
	type InputAuthor,
} from "@earendil-works/pi-roam/v1/harness";
import type { MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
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
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import { Bots } from "../contract.ts";
import { BotStore } from "../server.ts";
import { MOVE_NAMESPACE } from "../thread-move.ts";
import {
	ThreadBackEntry,
	ThreadEntry,
	ThreadMovedEntry,
	ThreadResultEntry,
	ThreadStarter,
} from "../threads-contract.ts";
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
/** The main chat's context as its next request would have it. */
const contextNow = async () => {
	const { durable } = await h.harness(context);
	return read(await (await durable.conversation(ROOT_CONVERSATION_ID, context))!.context(context));
};
const say = async (text: string, answer: string) => {
	h.respond([fauxAssistantMessage(answer)]);
	await h.ask(text, context);
};
const idOf = async (text: string) => {
	const found = (await entries()).find(
		({ kind, model }) => /^pi\.(harness\.input|assistant)$/.test(kind) && JSON.stringify(model).includes(text),
	);
	assert.ok(found, text);
	return found.id;
};
/** Has the bot call its tool with `args`, then answer; what the tool answered. */
const move = async (args: Record<string, unknown>, text = "Move it to a thread") => {
	const code = `return await tools.${MOVE_NAMESPACE.name}__move(${JSON.stringify(args)})`;
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Moved."),
	]);
	await h.ask(text, context);
	return h.results().at(-1)!.text;
};
const asBot = () =>
	server.host.root(async (ctx) => (await ctx.get(BotStore, {})).set({ id: "b", session: h.session }, ctx), context);
/** The entry that took a topic out, once it landed. */
const movedOut = async () => {
	await eventually("it moved out", async () => (await entries()).some((entry) => ThreadMovedEntry.is(entry)));
	return (await entries()).filter((entry) => ThreadMovedEntry.is(entry)).at(-1)!;
};
const undo = (entry: Awaited<ReturnType<typeof movedOut>>) =>
	h.host.root(
		async (ctx) =>
			(await ctx.get(ThreadStarter, { session: h.session })).undoMove(
				{ conversation: entry.data.conversation, entry: entry.id },
				ctx,
			),
		context,
		{ principal: { kind: "server" } },
	);
const cameBack = () =>
	eventually("it came back", async () => (await entries()).some((entry) => ThreadBackEntry.is(entry)));
const compact = async (summary: string) => {
	const { durable } = await h.harness(context);
	const chat = (await durable.conversation(ROOT_CONVERSATION_ID, context))!;
	await chat.configure({ compaction: { keepRecentTokens: 1 } }, context);
	let asked = "";
	h.respond([
		(request) => {
			asked = read(request);
			return fauxAssistantMessage(summary);
		},
	]);
	await chat.compact(undefined, context);
	await eventually("the summary", async () => (await contextNow()).includes(summary));
	return asked;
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

it("moves a topic with its tool calls to a thread that waits, and brings it back as it was", async () => {
	await asBot();
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return 'Fares: 40'" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("By train to Lisbon."),
	]);
	await h.ask("How do I get to Lisbon?", context);
	await say("And which tea?", "Green tea.");
	await say("Tea in Lisbon?", "There is a tea house in Lisbon.");
	const before = await contextNow();
	const answer = await move({
		title: "Lisbon",
		messages: [await idOf("How do I get"), await idOf("By train")],
		shared: [await idOf("Tea in Lisbon?")],
		note: "By train. Dates open.",
	});
	assert.match(answer, /"moved":2,"copied":3,"leftOut":0,"stayed":\[\],"toolResults":1/);
	const out = await movedOut();
	const now = await contextNow();
	assert.doesNotMatch(now, /How do I get|By train to|Fares: 40/);
	assert.match(now, /which tea[\s\S]*Tea in Lisbon\?[\s\S]*A topic moved from this chat to the thread “Lisbon”/);
	assert.match(JSON.stringify(await entries()), /How do I get to Lisbon\?[\s\S]*Fares: 40/);
	const thread = await entries(out.data.conversation);
	assert.match(
		JSON.stringify(thread),
		/How do I get to Lisbon\?[\s\S]*By train to Lisbon\.[\s\S]*Tea in Lisbon\?[\s\S]*Dates open/,
	);
	assert.equal(
		thread.some(({ kind }) => kind === "pi.assistant"),
		false,
		"it waits for the person",
	);

	// What is said in either place meanwhile stays; asked twice, it comes back once.
	await h.restart(context);
	assert.doesNotMatch(await contextNow(), /How do I get/);
	await say("Something since", "Noted.");
	await Promise.all([undo(out), undo(out)]);
	await cameBack();
	const back = await contextNow();
	assert.match(
		back,
		/How do I get to Lisbon\?[\s\S]*Fares: 40[\s\S]*By train to Lisbon\.[\s\S]*which tea[\s\S]*Something since/,
	);
	assert.doesNotMatch(back, /A topic moved/);
	assert.ok(back.startsWith(before.slice(0, -1)), "all of it is where it was");
	assert.equal((await entries()).filter((entry) => ThreadBackEntry.is(entry)).length, 1);
	assert.match(await move({ title: "Lisbon", messages: [await idOf("By train")], note: "Again." }), /Lisbon \(2\)/);
});

it("does what the person asked in the thread, and takes in its report", async () => {
	await asBot();
	await say("Plan the garden", "Beans first.");
	const messages = [await idOf("Plan the garden"), await idOf("Beans first")];
	const code = `return await tools.${MOVE_NAMESPACE.name}__move(${JSON.stringify({ title: "Garden", messages, note: "Beans.", task: "Draw it" })})`;
	const reported = gate();
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
		// The thread and the chat ask in either order; the chat is held until the thread's report has come.
		...[0, 1].map(() => async (request: { readonly messages: readonly { readonly role: string }[] }) => {
			if (read(request).includes("Your note on it")) return fauxAssistantMessage("Drawn.");
			await reported.promise;
			return fauxAssistantMessage("Moved.");
		}),
	]);
	const run = h.ask("Move the garden to a thread and draw it", context);
	const { durable } = await h.harness(context);
	await eventually("the thread's answer", async () => {
		const inbox = await durable.commit(async (tx) => JSON.stringify(await tx.scanConversations({}, 20)), context);
		const ids = (JSON.parse(inbox) as { items: { id: typeof ROOT_CONVERSATION_ID }[] }).items.map(({ id }) => id);
		for (const id of ids)
			if (id !== ROOT_CONVERSATION_ID && JSON.stringify(await entries(conversationKey(id))).includes("Drawn."))
				return true;
		return false;
	});
	assert.match(await contextNow(), /Plan the garden/, "nothing leaves while the chat answers");
	reported.resolve();
	await run;
	await movedOut();
	await eventually("the report", async () => (await told()).length === 1);
	const now = await contextNow();
	assert.doesNotMatch(now, /Plan the garden|Beans first/);
	assert.match(now, /Drawn\./);
});

it("keeps a moved topic out of a later summary, and brings it back after one", async () => {
	await asBot();
	await say("Lisbon by night", "Go to Alfama.");
	await say("Something else", "Sure.");
	await move({ title: "Lisbon", messages: [await idOf("Lisbon by night"), await idOf("Alfama")], note: "Alfama." });
	const out = await movedOut();
	assert.doesNotMatch(await compact("SUMMARY"), /by night|Go to Alfama/);
	await undo(out);
	await cameBack();
	assert.match(
		await contextNow(),
		/SUMMARY[\s\S]*back in this chat[\s\S]*Person: Lisbon by night[\s\S]*You: Go to Alfama\./,
	);
});

it("waits for a summary being written before it takes a topic out", async () => {
	await asBot();
	await say("Lisbon by night", "Go to Alfama.");
	await say("Something else", "Sure.");
	const messages = [await idOf("Something else"), await idOf("Sure.")];
	const { durable } = await h.harness(context);
	const chat = (await durable.conversation(ROOT_CONVERSATION_ID, context))!;
	await chat.configure({ compaction: { keepRecentTokens: 1 } }, context);
	const writing = gate();
	const written = gate();
	h.respond([
		async () => {
			writing.resolve();
			await written.promise;
			return fauxAssistantMessage("SUMMARY");
		},
	]);
	await chat.compact(undefined, context);
	await writing.promise;
	await move({ title: "Else", messages, note: "Nothing." });
	await new Promise((settled) => setTimeout(settled, 1_200));
	assert.equal(
		(await entries()).some((entry) => ThreadMovedEntry.is(entry)),
		false,
	);
	written.resolve();
	const out = await movedOut();
	const summary = (await entries()).find(({ kind }) => kind === "pi.compaction")!;
	assert.ok(summary.id < out.id);
});

it("lands a move cut off by a restart", async () => {
	await asBot();
	await say("Lisbon by night", "Go to Alfama.");
	await move({ title: "Lisbon", messages: [await idOf("Lisbon by night"), await idOf("Alfama")], note: "Alfama." });
	await h.restart(context);
	await movedOut();
	assert.doesNotMatch(await contextNow(), /by night/);
	assert.equal((await entries()).filter((entry) => ThreadMovedEntry.is(entry)).length, 1);
});

it("leaves the oldest messages in the chat where a topic is too long for a thread", async () => {
	await asBot();
	await say(`Old ${"a".repeat(25_000)}`, "Ok, old.");
	await say(`New ${"b".repeat(25_000)}`, "Ok, new.");
	const messages = await Promise.all(["Old aaa", "Ok, old", "New bbb", "Ok, new"].map(idOf));
	assert.match(await move({ title: "Long", messages, note: "x" }), /"moved":3,"copied":3,"leftOut":1/);
	const out = await movedOut();
	assert.match(JSON.stringify(await entries(out.data.conversation)), /1 older messages did not fit and stayed there/);
	const now = await contextNow();
	assert.match(now, /Old aaa/);
	assert.doesNotMatch(now, /New bbb|Ok, old/);
});

const IMAGE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
/** Puts `text` before the main chat as `author`'s, with a mentioned file and its image, and has it answered. */
const sends = async (text: string, answer: string, author: InputAuthor, files = false) => {
	const open = await h.harness(context);
	h.respond([fauxAssistantMessage(answer)]);
	const label = "plan.txt";
	const at = text.indexOf(`@${label}`);
	const mention = {
		mention: {
			type: "test.file" as MentionTypeName,
			subject: null,
			label,
			at,
			end: at + label.length + 1,
			outcome: "expanded" as const,
		},
		content: [
			{ type: "text" as const, text: "FILE: house number 7" },
			{ type: "image" as const, data: IMAGE, mimeType: "image/png" },
		],
	};
	const id = await open.submit(
		undefined,
		{ text, requestId: uuidv7(), author, mentions: async () => ({ text, mentions: files ? [mention] : [] }) },
		context,
	);
	await (await open.durable.submission(id, context))!.wait(context);
};
/** The context of a thread, as its next request would have it. */
const threadNow = async (conversation: ConversationKey) => {
	const { durable } = await h.harness(context);
	return read(await (await durable.conversation(conversationId(conversation), context))!.context(context));
};

it("takes a message's file and image along, and brings them back after a summary too", async () => {
	await asBot();
	const { person } = await owner(server, context);
	await sends("Where is it? See @plan.txt", "At the corner.", { kind: "person", person, name: "P" }, true);
	await say("Something else", "Sure.");
	await move({ title: "Place", messages: [await idOf("Where is it"), await idOf("At the corner")], note: "Corner." });
	const out = await movedOut();
	assert.doesNotMatch(await contextNow(), /house number 7|"type":"image"/);
	assert.match(await threadNow(out.data.conversation), /Where is it\?[\s\S]*house number 7[\s\S]*"type":"image"/);
	await compact("SUMMARY");
	await undo(out);
	await cameBack();
	assert.match(await contextNow(), /SUMMARY[\s\S]*Where is it\?[\s\S]*house number 7[\s\S]*"type":"image"/);
});

it("can undo again where an undo came to nothing", async () => {
	await asBot();
	await say("Lisbon by night", "Go to Alfama.");
	await move({ title: "Lisbon", messages: [await idOf("Lisbon by night"), await idOf("Alfama")], note: "x" });
	const out = await movedOut();
	const { durable } = await h.harness(context);
	const release = gate();
	const began = gate();
	h.respond([
		async () => {
			began.resolve();
			await release.promise;
			return fauxAssistantMessage("Later.");
		},
	]);
	const run = h.ask("Busy", context);
	await began.promise;
	await undo(out);
	const undone = () =>
		h.host.root(
			async (ctx) =>
				(await ctx.get(ThreadStarter, { session: h.session })).undone({ conversation: out.data.conversation }, ctx),
			context,
			{ principal: { kind: "server" } },
		);
	assert.equal(await undone(), true, "it is about to come back");
	const tasks = await durable.commit(
		async (tx) => (await tx.scanTasks({ kind: "abhi.bots.thread-back-task" }, 10)).items,
		context,
	);
	await durable.abortTask(tasks[0]!.id, context);
	release.resolve();
	await run;
	assert.equal(await undone(), false);
	await undo(out);
	await cameBack();
	assert.match(await contextNow(), /Lisbon by night/);
	assert.equal(await undone(), true);
});

it("takes what the bot said between a question and its answer along, and tells of what stays", async () => {
	await asBot();
	h.respond([
		fauxAssistantMessage(
			[{ type: "text", text: "Let me look that up." }, fauxToolCall("codemode", { code: "return 'Fares: 40'" })],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("By train to Lisbon."),
	]);
	await h.ask("How do I get to Lisbon?", context);
	await say("And which tea?", "Green tea.");
	const answer = await move({ title: "L", messages: [await idOf("How do I get"), await idOf("By train")], note: "x" });
	assert.match(answer, /"moved":3,"copied":3,"leftOut":0,"stayed":\[\],"toolResults":1/);
	const out = await movedOut();
	assert.doesNotMatch(await contextNow(), /How do I get|look that up|Fares: 40|By train to/);
	assert.match(await threadNow(out.data.conversation), /How do I get[\s\S]*look that up[\s\S]*By train to/);

	const part = await move({ title: "Tea", messages: [await idOf("Green tea")], note: "x" });
	assert.match(part, new RegExp(`"moved":1,"copied":1,"leftOut":0,"stayed":\\[${await idOf("And which tea")}\\]`));
});

it("moves a message once, also where two moves wait to land", async () => {
	await asBot();
	await say("Question A", "Reply A.");
	await say("Question B", "Reply B.");
	const [a, reply, b] = await Promise.all(["Question A", "Reply A.", "Question B"].map(idOf));
	const call = (args: object) =>
		`tools.${MOVE_NAMESPACE.name}__move(${JSON.stringify(args)}).then((it) => it.thread, (error) => error.message)`;
	const first = call({ title: "First", messages: [a, reply], note: "x" });
	const second = call({ title: "Second", messages: [reply, b], note: "x" });
	for (const code of [`return [await ${first}, await ${second}]`]) {
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Moved."),
		]);
		await h.ask("Move both", context);
		assert.match(h.results().at(-1)!.text, new RegExp(`"First"[\\s\\S]*already moved[^"]*${reply}`));
	}
	await movedOut();
	assert.match(await contextNow(), /Question B/);
	assert.equal((await entries()).filter((entry) => ThreadMovedEntry.is(entry)).length, 1);
});

it("never leaves an answer at the head of the chat without a question", async () => {
	await asBot();
	await say("The first question", "Its answer.");
	await move({ title: "First", messages: [await idOf("The first question")], note: "x" });
	const out = await movedOut();
	const now = JSON.parse(await contextNow()) as { role: string }[];
	assert.equal(now[0]?.role, "user");
	assert.doesNotMatch(JSON.stringify(now), /The first question/);
	assert.match(JSON.stringify(now), /moved to the thread “First”/);
	await undo(out);
	await cameBack();
	assert.match(await contextNow(), /The first question[\s\S]*Its answer/);
});

it("brings back only what it took out, where a summary came before it", async () => {
	await asBot();
	await say("Lisbon by night", "Go to Alfama.");
	await say("Something else", "Sure.");
	const messages = [await idOf("Lisbon by night"), await idOf("Go to Alfama")];
	const { durable } = await h.harness(context);
	const chat = (await durable.conversation(ROOT_CONVERSATION_ID, context))!;
	await chat.configure({ compaction: { keepRecentTokens: 1 } }, context);
	const code = `return await tools.${MOVE_NAMESPACE.name}__move(${JSON.stringify({ title: "L", messages, note: "x" })})`;
	const release = gate();
	const began = gate();
	const later = async (request: { readonly messages: readonly { readonly role: string }[] }) => {
		if (read(request).includes("<conversation>")) return fauxAssistantMessage("SUMMARY of it all");
		began.resolve();
		await release.promise;
		return fauxAssistantMessage("Moved.");
	};
	h.respond([fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }), later, later]);
	const run = h.ask("Move it", context);
	await began.promise;
	await chat.compact(undefined, context);
	await new Promise((settled) => setTimeout(settled, 500));
	release.resolve();
	await run;
	const out = await movedOut();
	assert.match(await contextNow(), /SUMMARY of it all/);
	await undo(out);
	await cameBack();
	assert.doesNotMatch(await contextNow(), /<messages>|Go to Alfama/);
});

it("says that messages were copied where none left the chat", async () => {
	await asBot();
	await say("Tea in Lisbon?", "There is a tea house.");
	await move({ title: "Tea", messages: [], shared: [await idOf("Tea in Lisbon?")], note: "x" });
	const out = await movedOut();
	assert.deepEqual([out.data.count, out.data.copied], [0, 1]);
	const now = await contextNow();
	assert.match(now, /Tea in Lisbon\?/);
	assert.match(now, /copied to the thread “Tea”/);
	assert.doesNotMatch(now, /not here/);
});

it("moves what other agents and threads reported, with their names, and brings it back", async () => {
	await asBot();
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return 'Fares: 40'" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("By train."),
	]);
	await h.ask("How do I get there?", context);
	const conversation = "77" as ConversationKey;
	await sends("The hotel has rooms.", "Good to know.", {
		kind: "subagent",
		conversation,
		name: "Hotels",
		outcome: "answered",
	});
	const session = h.session;
	await sends("The sync is fixed.", "Thanks.", { kind: "agent", session, name: "Workspace Sync" });
	h.respond([fauxAssistantMessage("Six sorted.")]);
	await start("Tidy the list");
	await eventually("its report", async () => (await told()).length === 1);
	const report = (await entries()).find((entry) => ThreadResultEntry.is(entry))!.id;
	await say("Something else", "Sure.");
	const before = await contextNow();

	// The report starts a turn of its own: the one before it leaves whole, with its tool calls.
	await move({ title: "Way", messages: [await idOf("How do I get there"), await idOf("By train")], note: "x" });
	const way = await movedOut();
	assert.doesNotMatch(await contextNow(), /How do I get there|Fares: 40|By train/);
	assert.match(await contextNow(), /The hotel has rooms/);
	await undo(way);
	await cameBack();

	const messages = await Promise.all(["The hotel has", "Good to know", "The sync is", "Thanks."].map(idOf));
	await move({ title: "Reports", messages: [...messages, report], note: "x" });
	await eventually("it moved out", async () => (await entries()).filter((e) => ThreadMovedEntry.is(e)).length === 2);
	const out = await movedOut();
	assert.match(
		await threadNow(out.data.conversation),
		/Hotels: The hotel has rooms[\s\S]*You: Good to know[\s\S]*Workspace Sync: The sync is fixed[\s\S]*Tidy the list: Six sorted/,
	);
	assert.doesNotMatch(await contextNow(), /hotel has rooms|sync is fixed|Six sorted/);
	await undo(out);
	await eventually("it came back", async () => (await entries()).filter((e) => ThreadBackEntry.is(e)).length === 2);
	assert.ok((await contextNow()).startsWith(before.slice(0, -1)));
});

it("refuses to move what is no message or is moved already", async () => {
	await asBot();
	await say("Lisbon by night", "Go to Alfama.");
	const lisbon = await idOf("Lisbon by night");
	assert.match(await move({ title: "X", messages: [lisbon, 9_999], note: "x" }), /no message[\s\S]*9999/);
	await move({ title: "Lisbon", messages: [lisbon], note: "x" });
	await movedOut();
	assert.match(await move({ title: "Again", messages: [lisbon], note: "x" }), /already moved/);
	assert.equal((await entries()).filter((entry) => ThreadMovedEntry.is(entry)).length, 1);
});

it("gives the tool in a bot's chat alone", async () => {
	assert.match(await move({ title: "X", messages: [1], note: "x" }), /move does not exist/);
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
