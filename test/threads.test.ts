// A bot's threads on a real worker with a faux model: started while the main chat answers, reported to it, refused where
// the agents may not start subagents or the asker may not reach them, and going on after a restart.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type PiRoamPrincipal, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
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
import { ThreadEntry, ThreadResultEntry, ThreadStarter } from "../threads-contract.ts";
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
const start = async (text: string, as: PiRoamPrincipal = { kind: "server" }) => {
	const { person, name } = await owner(server, context);
	return h.host.root(
		async (ctx) => (await ctx.get(ThreadStarter, { session: h.session })).start({ text, person, name }, ctx),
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
	await assert.rejects(start("x", by), /through the server/);
	await assert.rejects(
		server.host.root(
			async (ctx) => (await ctx.get(Bots, {})).startThread({ session: h.session, text: "x" }, ctx),
			context,
			{ principal: by },
		),
		/no bot's chat/,
	);
});
