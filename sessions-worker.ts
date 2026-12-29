// A bot's threads as sessions, on the worker of the bot's chat and of each thread: what the server asks of a chat, the
// bot's tool to start a thread, and how a thread tells the main chat its result.
//
// A thread tells it with its tool, in words of its own. Where it answered for the first time without doing so, the start of
// that answer is told; later answers are the person's conversation there, and the thread's to tell.
//
// A thread checks that it has no more access than its bot, over all it reaches, before each request to its model and, on a
// new worker, before any tool call. Pi Roam's own Restore brings an archived thread's roles back and starts a new worker, so it is checked then
// too: until it is settled the thread waits. A hook that throws is passed over, so this one never does.
import {
	allow,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	constant,
	contribute,
	deny,
	described,
	type EpochMs,
	type FacetHost,
	forbidden,
	invalid,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	type RegistryValue,
	RolePlaces,
	type SessionId,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	AssistantEntry,
	type ConversationId,
	defineDoc,
	defineDocFamily,
	defineExtension,
	defineTask,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	hookTask,
	LiveDoc,
	type TaskId,
	ToolTask,
	type Tx,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	HarnessPlugins,
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import {
	BotWork,
	ChatSide,
	LINE_MAX,
	Started,
	THREAD_INTRO,
	THREADS_NAMESPACE,
	ThreadBackEntry,
	ThreadMovedEntry,
} from "./sessions-contract.ts";
import { backEntry, inReach, isQuiet, movedEntry, moveTool, QUIET_MS, stayedEntry } from "./thread-move.ts";
import { lastSaid, planMove, quotedWhole } from "./thread-talk.ts";
import { type FromChat, OldMovedEntry, oneLine, ThreadText } from "./threads-contract.ts";
import { oldMoveUndone, undoOldMove } from "./threads-worker.ts";

/** How long filling in a prompt template may take. */
const EXPAND_MS = 10_000;
/** How often a move is tried, each time after a longer rest: two minutes in all. */
const MOVE_TRIES = 15;
const MOVE_RETRY_MS = 1_000;
/** How long to wait before the server is asked again. */
const RETRY_MS = 5_000;

/** How long a thread that waits for its access rests before it looks again. */
const CHECK_MS = 2_000;

type Sources = {
	readonly settings: RegistryValue<SessionSettings | undefined | null>;
	readonly harness: RegistryValue<OpenHarness | undefined>;
	readonly runtime: RegistryValue<WorkerRuntime>;
};

/** What was written for a request, so that a request asked again writes nothing. */
const WrittenDoc = defineDocFamily<{ done: boolean }, null>({
	kind: botsPlugin.id("thread-written"),
	version: 1,
	scope: "session",
	family: true,
	initial: () => ({ done: false }),
	checkpointWhen: () => true,
});

/** Set in a thread before it gets any role, and never taken off: other sessions are not held up by asking the server. */
const ThreadDoc = defineDoc<{ thread: boolean }>({
	kind: botsPlugin.id("is-thread"),
	version: 1,
	scope: "session",
	initial: () => ({ thread: false }),
	checkpointWhen: () => true,
});

/** Whether this thread told the main chat anything yet. */
const ToldDoc = defineDoc<{ told: boolean }>({
	kind: botsPlugin.id("thread-told"),
	version: 1,
	scope: "session",
	initial: () => ({ told: false }),
	checkpointWhen: () => true,
});

const chatOf = async ({ settings, harness }: Sources, context: Context) => {
	const open = (await until(harness, (value) => value !== undefined, context))!;
	await open.ready(context);
	const known = (await until(settings, (now) => now?.known === true, context)) as KnownSettings;
	if (open.closing || known.ended) throw invalid("args", "bots: this chat has ended");
	return { open, known, chat: (await open.durable.conversation(conversationId(known.main), context))! };
};

/** Asks the server as this session's agents. */
const asked = <T>(
	{ runtime }: Sources,
	act: (work: Reference<typeof BotWork>, root: Ctx<PiRoamPrincipal>) => Promise<T>,
	context: Context,
): Promise<T> =>
	runtime.value.host.root(
		async (root) => act(await root.get(BotWork, { session: runtime.value.session }), root),
		context,
	);

/** Waits until the thread has no more access than its bot; for a stop, no longer than `context`. */
async function settled(sources: Sources, context: Context): Promise<void> {
	while (context.abortSignal?.aborted !== true) {
		const clean = await asked(sources, (work, root) => work.check({}, root), context).catch(() => false);
		if (clean) return;
		await new Promise<void>((resume) => {
			const timer = setTimeout(resume, CHECK_MS);
			context.abortSignal?.addEventListener("abort", () => {
				clearTimeout(timer);
				resume();
			});
		});
	}
}

/** Tells the main chat of a thread's first answer, which the thread itself told nothing of. */
const telling = (sources: Sources) =>
	defineTask<{ line: string }, { phase: "tell" }, null>({
		name: botsPlugin.id("thread-tell-first"),
		version: 1,
		initial: () => ({ phase: "tell" }),
		phases: {
			tell: async ({ input: { line } }, runtime, context) => {
				const told = await asked(
					sources,
					(work, root) => work.tell({ line, request: "first" }, root),
					context,
				).then(
					() => true,
					(error: unknown) => {
						if (context.abortSignal?.aborted) throw error;
						return false;
					},
				);
				await runtime.commit(
					() =>
						told
							? { status: "terminal", outcome: { status: "completed", result: null } }
							: { status: "sleeping", checkpoint: { phase: "tell" }, until: runtime.now() + RETRY_MS },
					context,
				);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

type MoveInput = {
	title: string;
	request: string;
	parts: ReturnType<typeof quotedWhole>;
	from: FromChat;
	task?: string;
	/** What it was given, what leaves the chat, and of that what a line takes the place of. */
	given: EntryId[];
	drop: EntryId[];
	stub: EntryId[];
	count: number;
};
type MovePhase =
	| { phase: "thread"; tries: number }
	| { phase: "land"; session: SessionId; title: string }
	| { phase: "stay"; why: string; tries: number };

const MOVING = botsPlugin.id("thread-session-move");

/**
 * Moves a topic: first the thread is there with the messages, then they leave this chat's context. Two sessions share no
 * commit, so a stop in between leaves the messages in both, never in neither, and the task then goes on by itself. Where the
 * thread can't be made, they stay, and the chat is told.
 */
const moving = (sources: Sources) =>
	defineTask<MoveInput, MovePhase, null>({
		name: MOVING,
		version: 1,
		initial: () => ({ phase: "thread", tries: 0 }),
		phases: {
			thread: async ({ input, state: { checkpoint } }, runtime, context) => {
				const { title, request, parts, from, task } = input;
				const topic = { title, request, parts, from, ...(task === undefined ? {} : { task }) };
				const made = await asked(sources, (work, root) => work.startMoved(topic, root), context).catch(
					(error: unknown) => {
						if (context.abortSignal?.aborted) throw error;
						return error instanceof Error ? error.message : String(error);
					},
				);
				await runtime.commit(() => {
					if (typeof made !== "string")
						return { status: "running", checkpoint: { phase: "land", session: made.session, title: made.title } };
					const tries = checkpoint.tries + 1;
					// What this plugin refuses stays refused; anything else may pass.
					if (tries >= MOVE_TRIES || made.startsWith("bots: "))
						return { status: "running", checkpoint: { phase: "stay", why: made, tries: 0 } };
					return {
						status: "sleeping",
						checkpoint: { phase: "thread", tries },
						until: runtime.now() + tries * MOVE_RETRY_MS,
					};
				}, context);
			},
			land: async ({ input, state: { checkpoint } }, runtime, context) => {
				const chat = (await runtime.conversation(runtime.conversationId, context))!;
				await chat.waitForIdle(context);
				await runtime.commit(async (tx) => {
					if (!(await isQuiet(tx, chat.id)))
						return { status: "sleeping", checkpoint, until: runtime.now() + QUIET_MS };
					// What a summary has replaced since the bot picked it is out already, and not ours to bring back.
					const near = await inReach(tx, chat.id, input.drop);
					const { session, title } = checkpoint;
					const moved = {
						session,
						title,
						count: input.count,
						copied: input.from.messages.length,
						drop: input.drop,
					};
					await chat.admit(tx, movedEntry(moved, near, input.stub, runtime.now()));
					return { status: "terminal", outcome: { status: "completed", result: null } };
				}, context);
			},
			stay: async ({ input, state: { checkpoint } }, runtime, context) => {
				const chat = (await runtime.conversation(runtime.conversationId, context))!;
				// Its start ends too, or it would show as starting for good.
				const ended = await asked(
					sources,
					(work, root) => work.cancel({ request: input.request }, root),
					context,
				).then(
					() => true,
					(error: unknown) => {
						if (context.abortSignal?.aborted) throw error;
						return false;
					},
				);
				await runtime.commit(async (tx) => {
					const tries = checkpoint.tries + 1;
					if (!ended && tries < MOVE_TRIES)
						return {
							status: "sleeping",
							checkpoint: { ...checkpoint, tries },
							until: runtime.now() + tries * MOVE_RETRY_MS,
						};
					await chat.admit(tx, stayedEntry(input.title, checkpoint.why, runtime.now()));
					return { status: "terminal", outcome: { status: "completed", result: null } };
				}, context);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

/** The undo of a move, by the entry that took its messages out. */
const BackDoc = defineDocFamily<{ task: TaskId | null; undone: boolean }, null>({
	kind: botsPlugin.id("thread-session-undo"),
	version: 1,
	scope: "session",
	family: true,
	initial: () => ({ task: null, undone: false }),
	checkpointWhen: () => true,
});

/** Brings a topic back to this chat. The thread, another session, keeps its copy. */
const Back = defineTask<{ mark: EntryId }, { phase: "land" }, null>({
	name: botsPlugin.id("thread-session-back"),
	version: 1,
	initial: () => ({ phase: "land" }),
	phases: {
		land: async ({ input: { mark } }, runtime, context) => {
			const chat = (await runtime.conversation(runtime.conversationId, context))!;
			await chat.waitForIdle(context);
			await runtime.commit(async (tx) => {
				if (!(await isQuiet(tx, chat.id)))
					return { status: "sleeping", checkpoint: { phase: "land" }, until: runtime.now() + QUIET_MS };
				const entry = await tx.entry(mark);
				if (ThreadMovedEntry.is(entry)) {
					const { session, title } = entry.data;
					const drop = entry.data.drop as EntryId[];
					const as = { kind: ThreadBackEntry.kind, data: { session, title, drop } };
					const back = await backEntry(tx, chat.id, as, drop, mark, runtime.now());
					(await tx.doc(BackDoc, String(mark), null)).undone = true;
					await chat.admit(tx, back);
				}
				return { status: "terminal", outcome: { status: "completed", result: null } };
			}, context);
		},
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

/** Whether an undo came back, or is about to; one that ended without that can be asked again. */
async function isBack(tx: Tx, mark: number): Promise<boolean> {
	const { task, undone } = await tx.doc(BackDoc, String(mark), null);
	return undone || (task !== null && ((await tx.task(task))?.state.status ?? "terminal") !== "terminal");
}

/** Those of `ids` that a move still to land gives to its thread. */
async function leavingAlready(tx: Tx, ids: readonly EntryId[]): Promise<EntryId[]> {
	const leaving = new Set<EntryId>();
	for (const status of ["pending", "running", "waiting", "sleeping", "completing"] as const) {
		let cursor: Parameters<Tx["scanTasks"]>[2];
		do {
			const page = await tx.scanTasks({ kind: MOVING, status }, 50, cursor);
			// Its own input, as `moving` declares it.
			for (const { input } of page.items) for (const id of (input as Pick<MoveInput, "drop">).drop) leaving.add(id);
			cursor = page.next;
		} while (cursor !== undefined);
	}
	return ids.filter((id) => leaving.has(id));
}

/** The entries of `chat` a topic may be picked from, the oldest first: those before the answer under way. */
async function pickable({ durable }: OpenHarness, chat: ConversationId, from: number, context: Context) {
	const first = (await durable.snapshot(LiveDoc, chat, context))?.run?.first;
	const conversation = (await durable.conversation(chat, context))!;
	const entries: EntryRecord[] = [];
	let cursor: Parameters<typeof conversation.entries>[2];
	do {
		const query = { order: "ascending", minEntryId: Math.max(1, from) as EntryId } as const;
		const page = await conversation.entries(query, 200, cursor, context);
		entries.push(...page.items);
		cursor = page.next;
	} while (cursor !== undefined);
	return first === undefined ? entries : entries.filter(({ id }) => id < first);
}

const topicTool = (sources: Sources, Moving: ReturnType<typeof moving>) =>
	moveTool(async ({ title: typed, messages: picked, shared, note, task }, api, context) => {
		const { open, chat } = await chatOf(sources, context);
		if (api.conversationId !== chat.id) throw forbidden("bots: only the main chat's topics move");
		const view = await chat.context(context);
		// A turn is read whole: from the start of the context, or further back where a message was picked there.
		const from = Math.min(...picked, ...shared, view.head?.head ?? 1);
		const plan = planMove(await pickable(open, chat.id, from, context), view, { move: picked, share: shared });
		if (typeof plan === "string") throw invalid("args", `bots: ${plan}`);
		const messages = plan.given.map(({ who, name, at, text }) => ({
			who,
			...(name === undefined ? {} : { name }),
			at,
			text,
		}));
		const title = oneLine(typed, 60);
		const given = plan.given.map(({ entry }) => entry);
		const left = plan.leftOut === 0 ? "" : ` (${plan.leftOut} older messages did not fit and stayed there.)`;
		const before = `${THREAD_INTRO}\n\nThe person moved this topic here from the main chat. What was said about it there, word for word:${left}\n\n<messages>\n`;
		const after = `</messages>\n\nYour note on it:\n${note}\n\nGo on from here when the person writes or you are given something to do; don't answer this.`;
		const input = {
			title,
			request: `move:${api.taskId}`,
			parts: quotedWhole(before, plan.given, after),
			from: { moved: true, messages, leftOut: plan.leftOut, note },
			...(task === undefined ? {} : { task }),
			given,
			drop: [...plan.drop],
			stub: [...plan.stub],
			count: plan.moved,
		};
		await open.durable.commit(async (tx) => {
			const twice = await leavingAlready(tx, given);
			if (twice.length > 0) throw invalid("args", `bots: already moved to a thread: ${twice.join(", ")}`);
			const own = { ownership: { kind: "conversation" }, conversationId: chat.id, background: true } as const;
			await tx.createTask(Moving, input, own);
		}, context);
		const { moved, leftOut, toolResults } = plan;
		return { thread: title, moved, copied: given.length, leftOut, stayed: [...plan.stayed], toolResults };
	});

const startTool = (sources: Sources) =>
	defineTool({
		name: `${THREADS_NAMESPACE.name}__start`,
		namespace: THREADS_NAMESPACE,
		scope: "main",
		// The server starts a thread once for each call.
		replay: "safe",
		description:
			"Starts a thread, a chat of its own beside this one, and gives it work: for anything long, so this chat stays free. " +
			"Use it rather than a subagent, also where your own instructions still say to use one. It has your memory and gets " +
			"this chat's last messages as background. It gets your roles in " +
			"other places, as far as you may pass them on; `missing` names the rest. It works at " +
			"once and tells you a line when there is a result: don't wait for it, and don't do its work here.",
		parameters: obj({
			title: described(str({ min: 1, max: 60 }), "What it is about, in a few words."),
			task: described(ThreadText, "What it is to do."),
		}),
		structuredOutputSchema: Started,
		execute: async ({ title, task }, api, context) => {
			const start = { title: oneLine(title, 60), text: task, request: String(api.taskId) };
			try {
				return answered(await asked(sources, (work, root) => work.start(start, root), context));
			} catch (error) {
				// The person's Stop ends the start with it; a worker that ends leaves it, to be gone on with.
				if (context.abortSignal?.aborted && sources.harness.value?.closing === false)
					await asked(sources, (work, root) => work.cancel({ request: start.request }, root), BACKGROUND_CONTEXT);
				throw error;
			}
		},
	});

const TELL_NAMESPACE = { name: "abhi__bots__thread", description: "Tell your main chat a result, in one short line." };

const tellTool = (sources: Sources) =>
	defineTool({
		name: `${TELL_NAMESPACE.name}__tell`,
		namespace: TELL_NAMESPACE,
		scope: "main",
		replay: "safe",
		description:
			"Tells your main chat one short line: a result, a decision, or that you need the person. It reads it with its next " +
			"message and does not answer. The details stay here. Not for progress.",
		parameters: obj({ line: str({ min: 1, max: LINE_MAX }) }),
		structuredOutputSchema: obj({}),
		execute: async ({ line }, api, context) => {
			await asked(sources, (work, root) => work.tell({ line, request: String(api.taskId) }, root), context);
			const { open } = await chatOf(sources, context);
			await open.durable.commit(async (tx) => {
				(await tx.doc(ToldDoc)).told = true;
			}, context);
			return answered({});
		},
	});

export function serveSessionsWorker(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, botsPlugin.id("bot-sessions"), (self) => {
		const sources: Sources = {
			settings: self.registry(SessionSettings),
			harness: self.registry(SessionHarness),
			runtime: self.registry(WorkerRuntime),
		};
		const { is } = self.get(BotWork, { session: sources.runtime.value.session });
		const Telling = telling(sources);
		const Moving = moving(sources);
		/** Whether this worker checked its thread's access: a restore starts a new one. */
		let checked = false;
		const always = defineExtension({
			name: botsPlugin.id("bot-sessions"),
			// In every session: what a worker left goes on before it knows what it is.
			tasks: [Telling, Moving, Back],
			hooks: [
				hook(ToolTask, {
					beforeTool: async (_call, api, context) => {
						if (checked || (await api.snapshot(ThreadDoc, context))?.thread !== true) return undefined;
						await settled(sources, context);
						if (context.abortSignal?.aborted) return { block: "bots: stopped before its access was checked" };
						checked = true;
						return undefined;
					},
				}),
				hook(GenerationTask, {
					beforeRequest: async (_request, api, context) => {
						const doc = await api.snapshot(ThreadDoc, context).catch(() => ({ thread: true }));
						if (doc?.thread !== true) return undefined;
						await settled(sources, context);
						if (!context.abortSignal?.aborted) checked = true;
						return undefined;
					},
					afterRun: async (run, api, context) => {
						const known = sources.settings.value;
						if (is.value !== "thread" || known?.known !== true) return undefined;
						if (api.conversationId !== conversationId(known.main)) return undefined;
						if ((await api.snapshot(ToldDoc, context))?.told === true) return undefined;
						const message = (await api.entry(AssistantEntry, run.answer, context))?.model?.[0];
						if (message?.role !== "assistant") return undefined;
						const said = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
						if (said.trim() === "") return undefined;
						await sources.harness.value?.durable.commit(async (tx) => {
							(await tx.doc(ToldDoc)).told = true;
						}, context);
						return { tasks: [hookTask(Telling, { line: oneLine(said, LINE_MAX) })] };
					},
				}),
			],
		});
		const chat = defineExtension({
			name: botsPlugin.id("bot-chat"),
			tools: [startTool(sources), topicTool(sources, Moving)],
		});
		const thread = defineExtension({ name: botsPlugin.id("bot-thread"), tools: [tellTool(sources)] });
		const given = self.writable<readonly (typeof always | typeof chat | typeof thread)[]>([always]);
		self.contribute(HarnessPlugins, given);
		self.on(is, async ({ value }, context) => {
			given.set(value === "chat" ? [always, chat] : value === "thread" ? [always, thread] : [always]);
			if (value === "chat") await asked(sources, (work, root) => work.resume({}, root), context);
		});
	});
	host.serve(
		ChatSide,
		(_params, _principal, _admitted, self) => {
			const sources: Sources = {
				settings: self.registry(SessionSettings),
				harness: self.registry(SessionHarness),
				runtime: self.registry(WorkerRuntime),
			};
			const { is } = self.get(BotWork, { session: sources.runtime.value.session });
			return {
				begin: async ({ text: typed }, ctx) => {
					const { known, chat } = await chatOf(sources, ctx);
					const deadline = (Date.now() + EXPAND_MS) as EpochMs;
					// A prompt template (`/name …`) is filled in, as Send does.
					const text = typed.startsWith("/")
						? (
								await (
									await ctx.get(Expansion, {})
								).expand({ conversation: known.main, text: typed, mentions: [], deadline }, ctx)
							).text
						: typed;
					const messages = lastSaid(await chat.context(ctx)).map(({ who, at, text }) => ({ who, at, text }));
					const from: FromChat | null =
						messages.length === 0 ? null : { moved: false, messages, leftOut: 0, note: "" };
					return { text, from, model: known.conversations.get(known.main)?.model ?? known.model };
				},
				used: async (_args, ctx) => {
					const { chat } = await chatOf(sources, ctx);
					return (await chat.entries({ order: "ascending" }, 1, undefined, ctx)).items.length > 0;
				},
				joined: async (_args, ctx) => {
					await until(is, (now) => now === "thread", ctx);
					const { open } = await chatOf(sources, ctx);
					await open.durable.commit(async (tx) => {
						(await tx.doc(ThreadDoc)).thread = true;
					}, ctx);
					return null;
				},
				places: (_args, ctx) =>
					sources.runtime.value.host.root(async (root) => {
						const all = { under: PI_WORKSPACE, kind: "", containers: false, makes: "", activity: false };
						const { list } = await root.get(RolePlaces, all);
						return (await until(list, () => true, root))!.rows.map(({ workspace, name, role, path }) => ({
							workspace,
							name,
							role,
							above: path.map((step) => step.workspace).filter((step) => step !== workspace),
						}));
					}, ctx),
				write: async ({ request, kind, data, parts }, ctx) => {
					const { open, chat } = await chatOf(sources, ctx);
					await open.durable.commit(async (tx) => {
						const written = await tx.doc(WrittenDoc, request, null);
						if (written.done) return;
						written.done = true;
						// What this plugin's own code hands on through its server.
						const content = parts as ReturnType<typeof quotedWhole>;
						const model = [{ role: "user" as const, content, timestamp: Date.now() }];
						await chat.admit(tx, { type: "write", entry: { kind, data: data as never, model } });
					}, ctx);
					return null;
				},
				undoMove: async ({ entry }, ctx) => {
					const { open, chat } = await chatOf(sources, ctx);
					await open.durable.commit(async (tx) => {
						const mark = await tx.entry(entry as EntryId);
						if (OldMovedEntry.is(mark) && mark.conversationId === chat.id) return undoOldMove(tx, mark);
						if (!ThreadMovedEntry.is(mark) || mark.conversationId !== chat.id)
							throw invalid("args", "bots: nothing moved there", { message: messages.message("gone") });
						if (await isBack(tx, entry)) return;
						const own = {
							ownership: { kind: "conversation" },
							conversationId: chat.id,
							background: true,
						} as const;
						(await tx.doc(BackDoc, String(entry), null)).task = await tx.createTask(Back, { mark: mark.id }, own);
					}, ctx);
					return null;
				},
				moveUndone: async ({ entry }, ctx) => {
					const { open } = await chatOf(sources, ctx);
					return open.durable.commit(async (tx) => {
						const mark = await tx.entry(entry as EntryId);
						return OldMovedEntry.is(mark) ? oldMoveUndone(tx, mark) : isBack(tx, entry);
					}, ctx);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("bots: through the server only")),
		},
	);
}
