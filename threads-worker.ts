// Starts a bot's threads on its session's worker, and tells the main chat how each of their runs ended.
//
// Only a session's agents may register a subagent, so a thread is started as them, through the objects Pi Roam gives
// worker code for that (`OpenHarness.objects`), and only while they may start subagents. The main agent takes no part
// in it, so it may be answering meanwhile.
//
// A thread's conversation, its anchor and its `delivery` task are made in one commit, then the thread is registered, then
// the task gives it what it starts with, sends it what to do and puts the card in the main chat. So a start cut off anywhere goes on
// by itself once registered, and is cleared away when a worker starts if it never was; asking again with the same request
// takes the thread that is there.
import {
	allow,
	type Context,
	constant,
	contribute,
	deny,
	type EpochMs,
	type FacetHost,
	forbidden,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type RegistryValue,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	type InputAuthor,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import { SubagentToolsKind } from "@earendil-works/pi-roam/v1/subagents";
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
	type Tx,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	inEffectAt,
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	type SessionObjects,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import { handoffTasks, handoffTool } from "./handoff.ts";
import { HandoffResultEntry } from "./handoff-contract.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import {
	backEntry,
	inReach,
	isQuiet,
	MOVE_NAMESPACE,
	type MoveDone,
	movedEntry,
	moveTool,
	QUIET_MS,
} from "./thread-move.ts";
import { lastSaid, planMove, quoted, quotedWhole, type Said, saidIn } from "./thread-talk.ts";
import {
	BotChat,
	type FromChat,
	FromChatEntry,
	oneLine,
	startOf,
	ThreadEntry,
	ThreadMovedEntry,
	ThreadResultEntry,
	ThreadStarter,
} from "./threads-contract.ts";

/** The most of an answer the main chat's bot reads; the thread has all of it. */
const RESULT_MAX = 4_000;
/** The most of what went wrong the main chat's bot reads. */
const DETAIL_MAX = 500;
/** How long filling in a prompt template may take. */
const EXPAND_MS = 10_000;

const DELIVER = botsPlugin.id("thread-deliver");

type Sources = {
	readonly settings: RegistryValue<SessionSettings | undefined | null>;
	readonly harness: RegistryValue<OpenHarness | undefined>;
};

/** Owns a thread's conversation, so neither the main chat's Stop nor its wait for idle reaches the thread. */
export const Anchor = defineTask<null, { phase: "done" }, null>({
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

/**
 * The title of a thread a person started, empty in any other conversation, whose reports are the subagents plugin's; and
 * the task that ended its newest run the main chat was told had no answer; and which entries of the main chat moved to it.
 */
const ThreadDoc = defineDoc<{
	title: string;
	told?: TaskId;
	move?: { drop: EntryId[]; undone: boolean; back?: TaskId };
}>({
	kind: botsPlugin.id("thread"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ title: "" }),
	checkpointWhen: () => true,
});

/** The thread a request made, by the person and the request. */
const RequestDoc = defineDocFamily<{ made: { thread: ConversationId; anchor: TaskId; title: string } | null }, null>({
	kind: botsPlugin.id("thread-request"),
	version: 1,
	scope: "session",
	family: true,
	initial: () => ({ made: null }),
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

/** Whether `conversation` is a subagent of the session, as this worker knows it. */
const registered = (now: SessionSettings | undefined | null, conversation: ConversationKey): boolean =>
	now?.known === true && now.conversations.get(conversation)?.name !== undefined;

/** `text`: what it is asked, by `author`; none: it waits for the person. `drop`: what moves to it out of the main chat. */
type Delivery = {
	thread: ConversationId;
	title: string;
	text?: string;
	author?: InputAuthor;
	from?: FromChat;
	drop?: EntryId[];
	/** Of a move: those of `drop` a line takes the place of, how many messages leave, and all the thread is given. */
	stub?: EntryId[];
	count?: number;
	given?: EntryId[];
	/** As stored before `author`. */
	person?: string;
	name?: string;
};

/** What a thread reads of the messages it starts with, around them. */
function aroundThem({ moved, leftOut, note }: FromChat): readonly [before: string, after: string] {
	if (!moved)
		return [
			"Background: the last messages of the main chat, from before this thread was started. They are not your task; use them only to understand it.\n\n<background>\n",
			"\n</background>",
		];
	const left = leftOut === 0 ? "" : ` (${leftOut} older messages did not fit and stayed there.)`;
	return [
		`The person moved this topic here from the main chat. What was said about it there, word for word:${left}\n\n<messages>\n`,
		`</messages>\n\nYour note on it:\n${note}\n\nGo on from here when the person writes or you are given something to do; don't answer this.`,
	];
}

/**
 * Gives a thread what it starts with, sends it what to do once it is registered, then puts its card in the main chat: a
 * commit takes one of them, so each is a step of its own, which a restart goes on from.
 */
export const delivery = ({ settings, harness }: Sources) =>
	defineTask<Delivery, { phase: "from" } | { phase: "send" } | { phase: "card" }, null>({
		name: DELIVER,
		version: 1,
		initial: ({ from }) => ({ phase: from === undefined ? "send" : "from" }),
		phases: {
			from: async ({ input: { thread, from, given } }, runtime, context) => {
				await until(settings, (now) => registered(now, conversationKey(thread)), context);
				const child = (await runtime.conversation(thread, context))!;
				const [before, after] = aroundThem(from!);
				await runtime.commit(async (tx) => {
					// A topic's messages are read again for what came with them; entries never change.
					const said: Said[] = [];
					for (const id of given ?? []) {
						const entry = await tx.entry(id);
						if (entry !== undefined) said.push(...[saidIn(entry) ?? []].flat());
					}
					const content =
						given === undefined
							? [{ type: "text" as const, text: `${before}${quoted(from!.messages)}${after}` }]
							: quotedWhole(before, said, after);
					const model = [{ role: "user" as const, content, timestamp: runtime.now() }];
					await child.admit(tx, { type: "write", entry: { kind: FromChatEntry.kind, data: from!, model } });
					return { status: "running", checkpoint: { phase: "send" } };
				}, context);
			},
			send: async ({ input }, runtime, context) => {
				const { thread, text } = input;
				await until(settings, (now) => registered(now, conversationKey(thread)), context);
				// Its model applies before its first request.
				await (await until(harness, (value) => value !== undefined, context))!.ready(context);
				const child = (await runtime.conversation(thread, context))!;
				// Stored as the server gave it.
				const person = { kind: "person", person: input.person as PersonId, name: input.name ?? "" } as const;
				await runtime.commit(async (tx) => {
					if (text !== undefined) await child.admit(tx, inputDraft(input.author ?? person, text, []));
					return { status: "running", checkpoint: { phase: "card" } };
				}, context);
			},
			card: async ({ input: { thread, title, text, from, drop, stub, count } }, runtime, context) => {
				const known = (await until(settings, (now) => now?.known === true, context)) as KnownSettings;
				const chat = conversationId(known.main);
				const main = (await runtime.conversation(chat, context))!;
				const data = { conversation: conversationKey(thread), title };
				if (drop !== undefined) await main.waitForIdle(context);
				await runtime.commit(async (tx) => {
					if (drop === undefined) {
						const card = `The person started the thread “${title}”, which works on this beside you. Don't do it here, and don't answer this.\n\n${text}`;
						await main.admit(tx, written(ThreadEntry.kind, data, card, runtime.now()));
					} else {
						if (!(await isQuiet(tx, chat)))
							return { status: "sleeping", checkpoint: { phase: "card" }, until: runtime.now() + QUIET_MS };
						// What a summary has replaced since the bot picked it is out already, and not ours to bring back.
						const near = await inReach(tx, chat, drop);
						(await tx.doc(ThreadDoc, thread)).move = { drop: near, undone: false };
						const copied = from?.messages.length ?? 0;
						const entry = movedEntry(
							{ ...data, count: count ?? copied, copied },
							near,
							stub ?? [],
							runtime.now(),
						);
						await main.admit(tx, entry);
					}
					return { status: "terminal", outcome: { status: "completed", result: null } };
				}, context);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

/** Brings back to the main chat, its conversation, what moved to a thread, once the chat is quiet. */
const Back = defineTask<{ thread: ConversationId; mark: EntryId }, { phase: "land" }, null>({
	name: botsPlugin.id("thread-back-task"),
	version: 1,
	initial: () => ({ phase: "land" }),
	phases: {
		land: async ({ input: { thread, mark } }, runtime, context) => {
			const main = (await runtime.conversation(runtime.conversationId, context))!;
			await main.waitForIdle(context);
			await runtime.commit(async (tx) => {
				if (!(await isQuiet(tx, main.id)))
					return { status: "sleeping", checkpoint: { phase: "land" }, until: runtime.now() + QUIET_MS };
				const doc = await tx.doc(ThreadDoc, thread);
				const data = { conversation: conversationKey(thread), title: doc.title };
				const entry = await backEntry(tx, main.id, data, doc.move?.drop ?? [], mark, runtime.now());
				if (doc.move !== undefined) doc.move.undone = true;
				await main.admit(tx, entry);
				return { status: "terminal", outcome: { status: "completed", result: null } };
			}, context);
		},
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

const isLive = async (tx: Tx, task: TaskId): Promise<boolean> =>
	((await tx.task(task))?.state.status ?? "terminal") !== "terminal";
const LIVE = ["pending", "running", "waiting", "sleeping", "completing"] as const;

/** Those of `ids` that a move still to land takes out of the chat. */
async function leavingAlready(tx: Tx, ids: readonly EntryId[]): Promise<EntryId[]> {
	const leaving = new Set<EntryId>();
	for (const status of LIVE) {
		let cursor: Parameters<Tx["scanTasks"]>[2];
		do {
			const page = await tx.scanTasks({ kind: DELIVER, status }, 50, cursor);
			// Its own input, as `delivery` declares it.
			for (const { input } of page.items) for (const id of (input as Delivery).drop ?? []) leaving.add(id);
			cursor = page.next;
		} while (cursor !== undefined);
	}
	return ids.filter((id) => leaving.has(id));
}

/** Tells the main chat, once, that a thread's run ended without an answer; nothing for any other conversation. */
async function tellEnd(
	{ durable }: OpenHarness,
	main: ConversationKey,
	thread: ConversationId,
	{ taskId, reason, detail }: { readonly taskId: TaskId; readonly reason: string; readonly detail?: string },
	context: Context,
): Promise<void> {
	const chat = (await durable.conversation(conversationId(main), context))!;
	await durable.commit(async (tx) => {
		const doc = await tx.doc(ThreadDoc, thread);
		if (doc.title === "" || doc.told === taskId) return;
		doc.told = taskId;
		const why =
			reason === "aborted"
				? "was stopped before it answered"
				: `failed (${reason}${detail === undefined ? "" : `: ${startOf(detail, DETAIL_MAX)}`})`;
		const text = `The thread “${doc.title}” ${why}. For your information; don't answer this.`;
		const data = { conversation: conversationKey(thread), title: doc.title };
		await chat.admit(tx, written(ThreadResultEntry.kind, data, text, Date.now()));
	}, context);
}

/** Ends the threads that were never registered: their starts were cut off, and nobody sees them. */
async function endLeftovers(
	{ durable }: OpenHarness,
	settings: KnownSettings,
	starting: ReadonlyMap<ConversationId, string>,
	context: Context,
): Promise<void> {
	const left = await durable.commit(async (tx) => {
		const found: TaskId[] = [];
		for (const status of ["pending", "running", "completing"] as const) {
			let cursor: Parameters<typeof tx.scanTasks>[2];
			do {
				const page = await tx.scanTasks({ kind: Anchor.definition.name, status }, 50, cursor);
				for (const { id } of page.items) {
					const thread = (await tx.scanConversations({ ownerTaskId: id }, 1)).items[0]?.id;
					if (thread === undefined || !(starting.has(thread) || registered(settings, conversationKey(thread))))
						found.push(id);
				}
				cursor = page.next;
			} while (cursor !== undefined);
		}
		return found;
	}, context);
	for (const anchor of left) await durable.abortTask(anchor, context);
}

/** Whether the server has `conversation` among the session's subagents: this worker's settings may still lack it. */
async function onServer(agent: SessionObjects["agent"], conversation: ConversationKey, context: Context) {
	const listed = await agent.settings.watch(context);
	try {
		return listed.value.rows.some((row) => row.conversation === conversation && row.name !== undefined);
	} finally {
		await listed.stop();
	}
}

type Asked = {
	/** One start: asked again, it is the same thread. */
	readonly key: string;
	/** What it is called, made unique among the session's threads. */
	readonly title: string;
	/** What the thread is given, read once it may be started. */
	readonly content: (open: OpenHarness, main: ConversationKey) => Promise<Omit<Delivery, "thread" | "title">>;
};

/**
 * Starts a thread as the session's agents, while they may start subagents. `starting`: the threads this worker is
 * starting, which are no leftovers though not registered yet, and their titles.
 */
async function makeThread(
	sources: Sources & { readonly runtime: RegistryValue<WorkerRuntime> },
	starting: Map<ConversationId, string>,
	{ key, title: line, content }: Asked,
	context: Context,
): Promise<{ conversation: ConversationKey; title: string }> {
	const { settings, harness, runtime } = sources;
	const open = (await until(harness, (value) => value !== undefined, context))!;
	await open.ready(context);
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
	}, context);
	if (!allowed) throw off();
	const given = await content(open, known.main);
	// `main` names the main agent.
	const names = new Set(["main", ...starting.values()]);
	for (const own of known.conversations.values()) if (own.name !== undefined) names.add(own.name);
	let title = line;
	for (let n = 2; names.has(title); n++) title = `${line} (${n})`;
	const Deliver = delivery(sources);
	const made = await open.durable.commit(async (tx) => {
		const asked = await tx.doc(RequestDoc, key, null);
		if (asked.made !== null) {
			const { thread, anchor, title } = asked.made;
			const ended = (await tx.task(anchor))?.state.status === "terminal";
			if (!ended || registered(settings.value, conversationKey(thread))) {
				starting.set(thread, title);
				return { thread, anchor, title };
			}
		}
		const twice = await leavingAlready(tx, given.given ?? []);
		if (twice.length > 0) throw invalid("args", `bots: already moved to a thread: ${twice.join(", ")}`);
		const anchor = await tx.createTask(Anchor, null, {
			ownership: { kind: "conversation" },
			conversationId: conversationId(known.main),
			background: true,
		});
		const ownership = { ownership: { kind: "task", taskId: anchor } } as const;
		const { id: thread } = await tx.createConversation(ownership);
		await tx.createTask(Deliver, { ...given, thread, title }, ownership);
		(await tx.doc(ThreadDoc, thread)).title = title;
		starting.set(thread, title);
		asked.made = { thread, anchor, title };
		return { thread, anchor, title };
	}, context);
	const conversation = conversationKey(made.thread);
	try {
		if (!registered(settings.value, conversation))
			try {
				await runtime.value.host.root((root) => spawn.addAgent({ conversation, name: made.title }, root), context);
			} catch (error) {
				// Registered all the same where only the answer was lost, or by the same request asked twice. Not known:
				// left as it is, for the person's next try or the next worker's start.
				const there = await onServer(objects.agent, conversation, context).catch(() => undefined);
				if (there === false) await open.durable.abortTask(made.anchor, context);
				if (there !== true) throw error;
			}
		await until(settings, (now) => registered(now, conversation), context);
	} finally {
		starting.delete(made.thread);
	}
	return { conversation, title: made.title };
}

/** The entries of `chat` that a topic may be picked from, the oldest first: those before the answer under way. */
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

export function serveThreads(host: FacetHost<PiRoamPrincipal>): void {
	const starting = new Map<ConversationId, string>();
	/** The hand-overs a tool call of this worker waits for. */
	const waiting = new Set<TaskId>();
	contribute(host, botsPlugin.id("threads"), (self) => {
		const settings = self.registry(SessionSettings);
		const harness = self.registry(SessionHarness);
		const handoffs = handoffTasks({ settings, harness, runtime: self.registry(WorkerRuntime) }, waiting);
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
				tasks: [Anchor, delivery({ settings, harness }), Report, Back, handoffs.Begin, handoffs.Watch],
				hooks: [
					hook(GenerationTask, {
						afterRun: async (run, api, context) => {
							const title = (await api.snapshot(ThreadDoc, api.conversationId, context))?.title;
							if (!title) return undefined;
							const message = (await api.entry(AssistantEntry, run.answer, context))?.model?.[0];
							if (message?.role !== "assistant") return undefined;
							// The result of handed work is the thread's: the main chat hears that it came, not what it says.
							if (HandoffResultEntry.is(await api.entry(run.first, context))) {
								const text = `The thread “${title}” got the result of work it handed to another session, and told the person there. For your information; don't answer this.`;
								return { tasks: [hookTask(Report, { title, text })] };
							}
							const said = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
							const answer = said.length > RESULT_MAX ? `${startOf(said, RESULT_MAX)}…` : said;
							const text = `The thread “${title}” answered the person there. For your information; don't answer this.\n\n<thread_answer>\n${answer}\n</thread_answer>`;
							return { tasks: [hookTask(Report, { title, text })] };
						},
						// Nothing durable calls this: an end it misses, the process gone, is told when the next worker starts.
						onRunEnd: async (end, api, context) => {
							const open = harness.value;
							const known = settings.value;
							if (end.kind === "unanswered" && open !== undefined && known?.known === true)
								await tellEnd(open, known.main, api.conversationId, end, context);
						},
					}),
				],
			}),
		]);
		self.on(harness, async ({ value: open }, context) => {
			if (open === undefined) return;
			const known = await until(settings, (now) => now !== undefined, context);
			if (known?.known !== true || known.ended || open.closing) return;
			await endLeftovers(open, known, starting, context);
			for (const [key, { name }] of known.conversations) {
				if (name === undefined) continue;
				const thread = conversationId(key);
				const failure = (await open.durable.snapshot(LiveDoc, thread, context))?.runFailure;
				if (failure !== undefined) await tellEnd(open, known.main, thread, failure, context);
			}
		});
	});
	// The bot's own tool, in a bot's chat alone.
	contribute(host, botsPlugin.id("thread-tools"), (self) => {
		const settings = self.registry(SessionSettings);
		const harness = self.registry(SessionHarness);
		const runtime = self.registry(WorkerRuntime);
		const { bot } = self.get(BotChat, { session: runtime.value.session });
		const move = moveTool(async ({ title, messages: picked, shared, note, task }, api, context) => {
			let done: Omit<MoveDone, "thread"> | undefined;
			const content = async (open: OpenHarness, main: ConversationKey) => {
				const chat = conversationId(main);
				if (api.conversationId !== chat) throw forbidden("bots: only the main chat's topics move");
				const view = await (await open.durable.conversation(chat, context))!.context(context);
				// A turn is read whole: from the start of the context, or further back where a message was picked there.
				const from = Math.min(...picked, ...shared, view.head?.head ?? 1);
				const plan = planMove(await pickable(open, chat, from, context), view, { move: picked, share: shared });
				if (typeof plan === "string") throw invalid("args", `bots: ${plan}`);
				const { moved, leftOut, toolResults } = plan;
				done = { moved, copied: plan.given.length, leftOut, stayed: [...plan.stayed], toolResults };
				const given = plan.given.map(({ who, name, at, text }) => ({
					who,
					...(name === undefined ? {} : { name }),
					at,
					text,
				}));
				const author = { kind: "conversation", conversation: main, name: "main", main: true } as const;
				return {
					...(task === undefined ? {} : { text: task, author }),
					from: { moved: true, messages: given, leftOut: plan.leftOut, note },
					drop: [...plan.drop],
					stub: [...plan.stub],
					count: moved,
					given: plan.given.map(({ entry }) => entry),
				};
			};
			const asked = { key: `move:${api.taskId}`, title: oneLine(title, 60), content };
			const { title: thread } = await makeThread({ settings, harness, runtime }, starting, asked, context);
			return { thread, ...done! };
		});
		const sources = { settings, harness, runtime };
		const handOff = handoffTool(sources, handoffTasks(sources, waiting).Begin, waiting, MOVE_NAMESPACE);
		const extension = defineExtension({
			name: botsPlugin.id("thread-tools"),
			namespace: MOVE_NAMESPACE,
			tools: [move, handOff],
		});
		const given = self.writable<readonly (typeof extension)[]>([]);
		self.contribute(HarnessPlugins, given);
		self.on(bot, ({ value }) => given.set(value === true ? [extension] : []));
	});
	host.serve(
		ThreadStarter,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const runtime = self.registry(WorkerRuntime);
			return {
				start: async ({ text: typed, request, person, name }, ctx) => {
					const said = typed.trim();
					if (said === "") throw invalid("args", "bots: an empty thread");
					const content = async (open: OpenHarness, main: ConversationKey) => {
						// A prompt template (`/name …`) is filled in, as Send does.
						const text = said.startsWith("/")
							? (
									await (
										await ctx.get(Expansion, {})
									).expand(
										{
											conversation: main,
											text: said,
											mentions: [],
											deadline: (Date.now() + EXPAND_MS) as EpochMs,
										},
										ctx,
									)
								).text
							: said;
						const chat = (await open.durable.conversation(conversationId(main), ctx))!;
						const last = lastSaid(await chat.context(ctx)).map(({ who, at, text }) => ({ who, at, text }));
						const author = { kind: "person", person, name } as const;
						return {
							text,
							author,
							...(last.length === 0 ? {} : { from: { moved: false, messages: last, leftOut: 0, note: "" } }),
						};
					};
					const asked = { key: `${person}:${request}`, title: oneLine(said, 60), content };
					return makeThread({ settings, harness, runtime }, starting, asked, ctx);
				},
				undoMove: async ({ conversation, entry }, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					const thread = conversationId(conversation);
					await open.durable.commit(async (tx) => {
						const mark = await tx.entry(entry);
						const { move } = await tx.doc(ThreadDoc, thread);
						if (!ThreadMovedEntry.is(mark) || mark.data.conversation !== conversation || move === undefined)
							throw invalid("args", "bots: nothing moved there", { message: messages.message("gone") });
						// Asked already, and about to land: a task that ended without landing can be asked again.
						if (move.undone || (move.back !== undefined && (await isLive(tx, move.back)))) return;
						move.back = await tx.createTask(
							Back,
							{ thread, mark: entry },
							{ ownership: { kind: "conversation" }, conversationId: mark.conversationId, background: true },
						);
					}, ctx);
					return null;
				},
				undone: async ({ conversation }, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					return open.durable.commit(async (tx) => {
						const { move } = await tx.doc(ThreadDoc, conversationId(conversation));
						return move?.undone === true || (move?.back !== undefined && (await isLive(tx, move.back)));
					}, ctx);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("bots: threads are started through the server")),
		},
	);
}
