// Starts a bot's threads on its session's worker, and reports their answers to the main chat.
//
// Only a session's agents may register a subagent, so a thread is started as them, through the objects Pi Roam gives
// worker code for that (`OpenHarness.objects`), and only while they may start subagents. The main agent takes no part
// in it, so it may be answering meanwhile.
import {
	allow,
	constant,
	contribute,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
import {
	AssistantEntry,
	defineDoc,
	defineExtension,
	defineTask,
	GenerationTask,
	hook,
	hookTask,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	inEffectAt,
	type KnownSettings,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { oneLine, ThreadEntry, ThreadResultEntry, ThreadStarter } from "./threads-contract.ts";

/** The most of an answer the main chat's bot reads; the thread has all of it. */
const RESULT_MAX = 4_000;

/** Owns a thread's conversation, so neither the main chat's Stop nor its wait for idle reaches the thread. */
const Anchor = defineTask<null, { phase: "done" }, null>({
	name: botsPlugin.id("thread-anchor"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context),
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

/** The title of a thread a person started; empty in any other conversation, whose reports are the subagents plugin's. */
const ThreadDoc = defineDoc<{ title: string }>({
	kind: botsPlugin.id("thread"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ title: "" }),
	checkpointWhen: () => true,
});

/** An entry the bot reads with its next message, starting no run; in a busy chat it waits for the next step. */
const written = (kind: string, data: { conversation: string; title: string }, text: string, now: number) => ({
	type: "write" as const,
	entry: {
		kind,
		data,
		model: [{ role: "user" as const, content: [{ type: "text" as const, text }], timestamp: now }],
	},
});

export function serveThreads(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, botsPlugin.id("threads"), (self) => {
		const settings = self.registry(SessionSettings);
		const Report = defineTask<{ title: string; text: string }, { phase: "report" }, null>({
			name: botsPlugin.id("thread-report"),
			version: 1,
			initial: () => ({ phase: "report" }),
			phases: {
				report: async ({ input: { title, text } }, runtime, context) => {
					const known = (await until(settings, (now) => now?.known === true, context)) as KnownSettings;
					const main = (await runtime.conversation(conversationId(known.main), context))!;
					const data = { conversation: conversationKey(runtime.conversationId), title };
					// In the commit that ends the task, so a restart reports nothing twice.
					await runtime.commit(async (tx) => {
						await main.admit(tx, written(ThreadResultEntry.kind, data, text, runtime.now()));
						return { status: "terminal", outcome: { status: "completed", result: null } };
					}, context);
				},
			},
			abort: (_task, runtime, context) =>
				runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
		});
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: botsPlugin.id("threads"),
				tasks: [Anchor, Report],
				hooks: [
					hook(GenerationTask, {
						afterRun: async (run, api, context) => {
							const title = (await api.snapshot(ThreadDoc, api.conversationId, context))?.title;
							if (!title) return undefined;
							const message = (await api.entry(AssistantEntry, run.answer, context))?.model?.[0];
							if (message?.role !== "assistant") return undefined;
							const said = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
							const answer = said.length > RESULT_MAX ? `${said.slice(0, RESULT_MAX)}…` : said;
							const text = `The thread “${title}” answered the person there. For your information; don't answer this.\n\n<thread_answer>\n${answer}\n</thread_answer>`;
							return { tasks: [hookTask(Report, { title, text })] };
						},
					}),
				],
			}),
		]);
	});
	host.serve(
		ThreadStarter,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const runtime = self.registry(WorkerRuntime);
			return {
				start: async ({ text: typed, person, name }, ctx) => {
					const text = typed.trim();
					if (text === "") throw invalid("args", "bots: an empty thread");
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					await open.ready(ctx);
					const known = settings.value;
					if (open.closing || !known?.known || known.ended) throw invalid("args", "bots: this chat has ended");
					const { objects } = open;
					const spawn = withTicks(objects?.agent, "spawn");
					const off = () => forbidden("bots: no subagents here", { message: messages.message("threadsOff") });
					if (objects === undefined || spawn === undefined) throw off();
					// As the agents, in a call of the worker's own.
					const allowed = await runtime.value.host.root(async (root) => {
						const tools = await inEffectAt(objects.here, undefined, SubagentToolsKind, root);
						return withTicks(tools, "use")?.enabled.value === true;
					}, ctx);
					if (!allowed) throw off();
					const names = new Set([...known.conversations.values()].flatMap((own) => own.name ?? []));
					// `main` names the main agent.
					names.add("main");
					const line = oneLine(text, 60);
					let title = line;
					for (let n = 2; names.has(title); n++) title = `${line} (${n})`;
					const main = conversationId(known.main);
					const made = await open.durable.commit(async (tx) => {
						const anchor = await tx.createTask(Anchor, null, {
							ownership: { kind: "conversation" },
							conversationId: main,
							background: true,
						});
						const { id } = await tx.createConversation({ ownership: { kind: "task", taskId: anchor } });
						(await tx.doc(ThreadDoc, id)).title = title;
						return { anchor, id };
					}, ctx);
					const conversation = conversationKey(made.id);
					try {
						await runtime.value.host.root((root) => spawn.addAgent({ conversation, name: title }, root), ctx);
					} catch (error) {
						await open.durable.abortTask(made.anchor, ctx);
						throw error;
					}
					// Its model applies before its first request.
					await until(
						settings,
						(now) => now?.known === true && now.conversations.get(conversation)?.name === title,
						ctx,
					);
					await open.submit(
						conversation,
						{ text, author: { kind: "person", person, name }, requestId: uuidv7() },
						ctx,
					);
					const card = `The person started the thread “${title}”, which works on this beside you. Don't do it here, and don't answer this.\n\n${text}`;
					const chat = (await open.durable.conversation(main, ctx))!;
					await chat.submit(written(ThreadEntry.kind, { conversation, title }, card, Date.now()), ctx);
					return { conversation, title };
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("bots: threads are started through the server")),
		},
	);
}
