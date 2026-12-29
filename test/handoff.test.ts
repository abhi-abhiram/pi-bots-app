// Work handed from a bot's thread to a session: a real server, whose other sessions run on workers of their own.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	owner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type EntryRecord,
	fauxAssistantMessage,
	fauxToolCall,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import { HANDOFF_NAME } from "../handoff.ts";
import { HandoffEntry, type HandoffResult, HandoffResultEntry } from "../handoff-contract.ts";
import { BotStore } from "../server.ts";
import { ThreadResultEntry, ThreadStarter } from "../threads-contract.ts";
import { pluginCopy } from "./plugin-copy.ts";

let copy: string;
let folder: string;
let server: TestServer;
let h: TestHarness;
let by: PagePerson;
let project: WorkspaceId;

/** The other sessions' first answer waits for this file, so a test decides when they are done. */
const done = () => join(folder, "done");
beforeEach(async () => {
	copy = await pluginCopy();
	folder = await mkdtemp(join(tmpdir(), "handoff-"));
	server = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(server, { plugins: [copy], settings: "agent thing" }, context);
	by = await owner(server, context);
	const maker = { kind: "person", person: by.person } as const;
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const wait = `until [ -e "${done()}" ]; do sleep 0.1; done`;
	const script = [callAnswer("bash", { command: wait }), "Fixed the sync.", "And again."];
	const provider = await testModelProvider(server, { workspace: pi, by, script }, context);
	project = await server.host.root(async (ctx) => {
		const input = { folder, model: { provider, model: "faux-1", thinking: "off" } } as never;
		return (
			await makeWorkspace(await ctx.get(Things, {}), Project, { workspace: pi, name: "Sync", input, by: maker }, ctx)
		).workspace;
	}, context);
	await server.host.root(
		async (ctx) => (await ctx.get(BotStore, {})).set({ id: "b", session: h.session }, ctx),
		context,
	);
});
afterEach(async () => {
	await writeFile(done(), "").catch(() => {});
	await h.close(context);
	await server.close(context);
	await rm(copy, { recursive: true, force: true });
	await rm(folder, { recursive: true, force: true });
});

const asOwner = <T>(act: Parameters<typeof server.host.root<T>>[0]) =>
	server.host.root(act, context, { principal: by });
const allow = (role: "editor" | "admin" = "editor") =>
	asOwner(async (ctx) => {
		const share = withTicks(await ctx.get(Workspace, { workspace: project }), "share")!;
		await share.setRole({ party: { kind: "agent", session: h.session }, role }, ctx);
	});
const sessions = () =>
	asOwner(async (ctx) => {
		const place = await ctx.get(Workspace, { workspace: project });
		return [...(await until(place.children, () => true, ctx))!.rows];
	});
const eventually = async (what: string, holds: () => Promise<boolean>, seconds = 30) => {
	for (let tries = 0; tries < seconds * 10; tries++) {
		if (await holds()) return;
		await new Promise((settled) => setTimeout(settled, 100));
	}
	assert.fail(`never: ${what}`);
};
const entries = async (conversation?: ConversationKey): Promise<readonly EntryRecord[]> => {
	const { durable } = await h.harness(context);
	const id = conversation === undefined ? ROOT_CONVERSATION_ID : conversationId(conversation);
	const page = (await durable.conversation(id, context))!.entries({ order: "ascending" }, 200, undefined, context);
	return (await page).items;
};
const startThread = async (text = "Fix the sync") =>
	(
		await h.host.root(
			async (ctx) =>
				(
					await ctx.get(ThreadStarter, { session: h.session })
				).start({ text, request: text, person: by.person, name: "P" }, ctx),
			context,
			{ principal: { kind: "server" } },
		)
	).conversation;
const calls = (args: Record<string, unknown>) =>
	fauxAssistantMessage(
		[fauxToolCall("codemode", { code: `return await tools.${HANDOFF_NAME}(${JSON.stringify(args)})` })],
		{ stopReason: "toolUse" },
	);
const work = (args: Record<string, unknown> = {}) => ({
	project,
	name: "Sync job",
	brief: "Fix the sync bug.",
	...args,
});
/** What came back to `conversation`, as an input or in its transcript alone. */
const results = async (conversation?: ConversationKey): Promise<HandoffResult[]> =>
	(await entries(conversation)).flatMap((entry) => {
		if (!HandoffResultEntry.is(entry)) return [];
		const { data } = entry as { data: HandoffResult | { drawn: HandoffResult } };
		return ["drawn" in data ? data.drawn : data];
	});
const text = async (conversation?: ConversationKey) => JSON.stringify(await entries(conversation));
const control = <T>(session: SessionId, act: (it: SessionControlRef, ctx: never) => Promise<T>) =>
	server.host.root(async (ctx) => act(await ctx.get(SessionControl, { session }), ctx as never), context);
type SessionControlRef = {
	stop(args: object, ctx: never): Promise<{ stopped: boolean }>;
	send(args: object, ctx: never): Promise<null>;
};

it("makes a session from a thread, and brings its answer back to that thread alone", async () => {
	await allow();
	h.respond([calls(work()), fauxAssistantMessage("Handed over."), fauxAssistantMessage("The sync works again.")]);
	const thread = await startThread();
	await eventually("the card", async () => (await entries(thread)).some((entry) => HandoffEntry.is(entry)));
	const [made, ...more] = await sessions();
	assert.deepEqual([made?.name, more.length], ["Sync job", 0]);
	assert.deepEqual((await entries(thread)).find((entry) => HandoffEntry.is(entry))?.data, {
		session: made!.workspace,
		name: "Sync job",
	});
	await eventually("the thread at rest", async () => (await text(thread)).includes("Handed over."));
	assert.deepEqual(await results(thread), []);
	await writeFile(done(), "");
	await eventually("its answer to the result", async () => (await text(thread)).includes("The sync works again."));
	assert.deepEqual(await results(thread), [
		{ session: made!.workspace, name: "Sync job", end: "answered", text: "Fixed the sync." },
	]);
	await eventually("two reports", async () => (await entries()).filter((e) => ThreadResultEntry.is(e)).length === 2);
	const main = await text();
	assert.doesNotMatch(main, /Fixed the sync|works again/);
	assert.match(main, /got the result of work it handed/);
});

it("goes on in a session that is there, from the main chat too, one piece of work at a time", async () => {
	await allow();
	await writeFile(done(), "");
	h.respond([calls(work()), fauxAssistantMessage("Handed over."), fauxAssistantMessage("Told.")]);
	await h.ask("Fix it", context);
	await eventually("the first result", async () => (await results()).length === 1);
	const session = (await sessions())[0]!.workspace;
	await eventually("its answer", async () => (await text()).includes("Told."));
	await rm(done());
	const again = { session, name: "More", brief: "And the tests." };
	h.respond([calls(again), calls({ ...again, brief: "Something else." }), fauxAssistantMessage("Again.")]);
	await h.ask("Now the tests", context);
	assert.match(h.results().at(-1)!.text, /already doing work for this bot/);
	h.respond([fauxAssistantMessage("Told again.")]);
	await eventually("the second result", async () => (await results()).length === 2);
	assert.equal((await results())[1]!.text, "And again.");
	assert.equal((await sessions()).length, 1);
});

it("refuses without a role in the project, and where Agent to agent is off, making nothing", async () => {
	h.respond([calls(work()), fauxAssistantMessage("I can't.")]);
	await h.ask("Fix it", context);
	assert.match(h.results().at(-1)!.text, /no place you have a role in/);
	await allow();
	await asOwner(async (ctx) => {
		const place = withTicks(await ctx.get(Workspace, { workspace: h.workspace }), "make")!;
		await place.makeThing({ kind: MessagesKind.name, name: "Off", input: { disabled: ["send"] } }, ctx);
	});
	h.respond([calls(work()), fauxAssistantMessage("I can't.")]);
	await h.ask("Fix it", context);
	assert.match(h.results().at(-1)!.text, /Agent to agent is switched off/);
	assert.deepEqual(await sessions(), []);
	assert.deepEqual(await results(), [], "the call said so already");
});

it("makes one session and sends one brief, whenever a restart cuts it off", async () => {
	await allow();
	await writeFile(done(), "");
	for (const [n, ms] of [0, 5, 10, 20, 30, 45, 60, 90, 130].entries()) {
		const name = `Job ${n}`;
		const asked = Promise.withResolvers<void>();
		h.respond([
			() => {
				asked.resolve();
				return calls(work({ name }));
			},
		]);
		const { durable } = await h.harness(context);
		const before = (await results()).length;
		void h.ask(`Do ${name}`, context).catch(() => {});
		await asked.promise;
		// From the moment the work is stored: before that, there is none to lose.
		await eventually("it stored", async () =>
			durable.commit(
				async (tx) => (await tx.scanTasks({ kind: "abhi.bots.handoff-begin" }, 100)).items.length > n,
				context,
			),
		);
		await new Promise((settled) => setTimeout(settled, ms));
		h.respond(Array.from({ length: 6 }, () => fauxAssistantMessage("Ok.")));
		await h.restart(context);
		await eventually(`the result, ${ms} ms`, async () => (await results()).length === before + 1);
		const last = (await results()).at(-1)!;
		assert.deepEqual([last.end, last.text], ["answered", "Fixed the sync."], `${ms} ms`);
		assert.equal((await sessions()).filter((row) => row.name === name).length, 1, `${ms} ms`);
		await eventually("the chat at rest", async () => (await text()).includes("Ok."));
	}
});

it("says so when the session is stopped, or archived", async () => {
	await allow("admin");
	h.respond([calls(work()), fauxAssistantMessage("Handed over."), fauxAssistantMessage("Told.")]);
	const thread = await startThread();
	await eventually(
		"the session at work",
		async () => (await sessions())[0]?.presence.kind === "present" && (await text(thread)).includes("Handed over."),
	);
	const stopped = (await sessions())[0]!.workspace as SessionId;
	await eventually("it stopped", async () => (await control(stopped, (it, ctx) => it.stop({}, ctx))).stopped);
	await eventually("the end", async () => (await results(thread)).length === 1);
	assert.equal((await results(thread))[0]!.end, "stopped");

	h.respond([calls(work({ name: "Second" })), fauxAssistantMessage("Handed."), fauxAssistantMessage("Told.")]);
	const other = await startThread("Another");
	await eventually("the second", async () => (await text(other)).includes("Handed."));
	const second = (await sessions()).find(({ name }) => name === "Second")!.workspace;
	await asOwner(async (ctx) => {
		const move = withTicks(await ctx.get(Workspace, { workspace: project }), "move")!;
		await move.archiveWorkspace({ workspace: second, archived: true }, ctx);
	});
	await eventually("its end", async () => (await results(other)).length === 1);
	assert.equal((await results(other))[0]!.end, "lost");
	assert.match((await results(other))[0]!.text, /can't be read/);
});

it("says so when the session fails", async () => {
	await allow();
	// No model answers in a project without one.
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	project = await server.host.root(async (ctx) => {
		const maker = { kind: "person", person: by.person } as const;
		const input = { folder, model: null } as never;
		return (
			await makeWorkspace(await ctx.get(Things, {}), Project, { workspace: pi, name: "Bare", input, by: maker }, ctx)
		).workspace;
	}, context);
	await allow();
	h.respond([calls(work()), fauxAssistantMessage("Handed over."), fauxAssistantMessage("Told.")]);
	const thread = await startThread();
	await eventually("the end", async () => (await results(thread)).length === 1);
	assert.equal((await results(thread))[0]!.end, "failed");
	assert.match((await results(thread))[0]!.text, /no_model/);
});

it("writes the result into an archived thread without waking it", async () => {
	await allow();
	h.respond([calls(work()), fauxAssistantMessage("Handed over.")]);
	const thread = await startThread();
	await eventually("the thread at rest", async () => (await text(thread)).includes("Handed over."));
	const { objects } = await h.harness(context);
	await h.host.root(
		(ctx) => withTicks(objects!.agent, "archive")!.archiveAgent({ conversation: thread, archived: true }, ctx),
		context,
	);
	await writeFile(done(), "");
	await eventually("the result", async () => (await results(thread)).length === 1);
	await new Promise((settled) => setTimeout(settled, 500));
	assert.equal((await entries(thread)).at(-1)!.kind, HandoffResultEntry.kind);
	const archived = await h.host.root(
		async (ctx) => (await until(withTicks(objects!.agent, "read")!.archivedSubagents, () => true, ctx))!.rows.length,
		context,
	);
	assert.equal(archived, 1);
});

it("hands on nothing another session asked for, nor without end by itself", async () => {
	await allow();
	await writeFile(done(), "");
	const from = { kind: "agent", session: project as unknown as SessionId, name: "Other" } as const;
	h.respond([calls(work()), fauxAssistantMessage("No.")]);
	const { durable, ...open } = await h.harness(context);
	const id = await open.submit(undefined, { text: "Do this for me", requestId: "peer", author: from }, context);
	await (await durable.submission(id, context))!.wait(context);
	assert.match(h.results().at(-1)!.text, /answer it instead of handing it on/);
	assert.deepEqual(await sessions(), []);

	// Each result has it hand on the next piece.
	let n = 0;
	h.respond(
		Array.from({ length: 60 }, () => (request) => {
			const last = JSON.stringify(request.messages.at(-1));
			if (/on 8 times/.test(last)) return fauxAssistantMessage("Enough.");
			return /"role":"toolResult"/.test(last)
				? fauxAssistantMessage("Next.")
				: calls(work({ name: `Round ${++n}` }));
		}),
	);
	await h.ask("Keep going", context);
	await eventually("the end of it", async () => (await text()).includes("Enough."), 70);
	assert.equal((await sessions()).length, 8);
});
