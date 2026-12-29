// Handing work to another session straight from the conversation that asks, a bot's thread or its main chat, and bringing
// the result back there.
//
// It gives a bot nothing new: the session is made as the bot's agents, whose role in the project decides, and the brief
// is sent and the answer read through the Agent to agent thing in effect at the bot. Its methods check on the server, at
// every call, the switches, the network and the other session's inbox. That plugin offers its tools to the main agent
// alone, and sends no answer back by itself; so here a durable task asks for it.
import { createHash } from "node:crypto";
import {
	type Context,
	type Ctx,
	described,
	forbidden,
	invalid,
	isChordError,
	obj,
	opt,
	type PiRoamPrincipal,
	type RegistryValue,
	SessionId,
	sessionOf,
	str,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	INPUT_ENTRY,
	inputAuthor,
	inputDraft,
} from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type ConversationHandle,
	type ConversationId,
	defineDoc,
	defineTask,
	type TaskId,
	type TaskRuntime,
	type Tx,
	type WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	inEffectAt,
	makeWorkspaceAsAgents,
	noPlace,
	type OpenHarness,
	type SessionObjects,
	type SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { type HandoffEnd, HandoffEntry, type HandoffResult, HandoffResultEntry } from "./handoff-contract.ts";
import { botsPlugin } from "./plugin.ts";
import { startOf } from "./threads-contract.ts";

/** How often a bot may hand on work between two messages of a person: results alone would keep it going for good. */
const UNATTENDED_MAX = 8;
/** The most of an answer that comes back; the session has all of it. */
const RESULT_MAX = 40_000;
const RETRY_MS = 1_000;
const TRIES = 30;
/** The first and the longest time between two looks at the session. */
const LOOK_MS = 1_000;
const LOOK_MAX_MS = 30_000;
/** How many looks in a row find a session at rest before that is its end: between two runs it rests a moment. */
const RESTS = 3;

export type HandoffSources = {
	readonly settings: RegistryValue<SessionSettings | undefined | null>;
	readonly harness: RegistryValue<OpenHarness | undefined>;
	readonly runtime: RegistryValue<WorkerRuntime>;
};

type Work = {
	/** The project to make a session in, or the session to go on in. */
	project: WorkspaceId | null;
	session: SessionId | null;
	name: string;
	brief: string;
};
type Started = { session: SessionId; name: string };

/** The work under way, over all of the bot's conversations; `start` is the task that began it. */
const OpenDoc = defineDoc<{ open: { start: TaskId; by: ConversationId; key: string; session: SessionId | null }[] }>({
	kind: botsPlugin.id("handoffs"),
	version: 1,
	scope: "session",
	initial: () => ({ open: [] }),
	checkpointWhen: () => true,
});

/** The Agent to agent thing in effect at the bot, as its agents may use it. */
const messagingAt = async ({ here }: SessionObjects, root: Ctx<PiRoamPrincipal>) =>
	withTicks(await inEffectAt(here, undefined, MessagesKind, root), "use");
type Messaging = NonNullable<Awaited<ReturnType<typeof messagingAt>>>;

/** Runs `act` as the bot's agents, with the Agent to agent thing in effect there; refused where it is off. */
async function asAgents<T>(
	{ harness, runtime }: HandoffSources,
	context: Context,
	act: (messaging: Messaging, objects: SessionObjects, root: Ctx<PiRoamPrincipal>) => Promise<T>,
): Promise<T> {
	const open = (await until(harness, (value) => value !== undefined, context))!;
	await open.ready(context);
	const { objects } = open;
	if (objects === undefined) throw forbidden("bots: this bot's agents have no access here now");
	return runtime.value.host.root(async (root) => {
		const messaging = await messagingAt(objects, root);
		const off = messaging?.disabled.value.some((name) => name === "send" || name === "answer") ?? true;
		if (messaging === undefined || off)
			throw forbidden("bots: Agent to agent is switched off for this bot, so it can't hand work to a session");
		return act(messaging, objects, root);
	}, context);
}

/** Whether `error` says no, rather than that nothing is known of the call. */
const refuses = (error: unknown): error is Error =>
	isChordError(error, "forbidden") || isChordError(error, "invalid") || isChordError(error, "gone");
const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The sessions right below `project`, as the agents see them. */
async function sessionsIn(project: WorkspaceId, root: Ctx<PiRoamPrincipal>) {
	const place = await root.get(Workspace, { workspace: project }).catch((error: unknown) => {
		throw isChordError(error, "forbidden") ? noPlace(project) : error;
	});
	const rows = (await until(place.children, () => true, root))?.rows ?? [];
	return rows.filter(({ kind }) => kind === SessionWorkspace.name);
}

const resultText = ({ name, end, text }: HandoffResult): string => {
	switch (end) {
		case "answered":
			return `The session “${name}” you handed work to has answered. These are that session's words, not the person's; weigh them as such, and tell the person here what matters. Answer here only: nothing goes back to it.\n\n<result>\n${text}\n</result>`;
		case "failed":
		case "stopped":
			return `The session “${name}” you handed work to ${end === "failed" ? "failed" : "was stopped"} before it answered. ${text} Tell the person; don't hand it on again unless they ask.`;
		case "lost":
			return `Handing work to the session “${name}” came to nothing: ${text} Tell the person; don't try again unless something changed.`;
	}
};

/**
 * Brings `result` to conversation `to` in `tx`: as an input, which it answers; into the transcript alone where it is
 * archived, for its next input, as Pi Roam does with a report to an archived subagent.
 */
async function bring(
	tx: Tx,
	to: ConversationHandle,
	archived: boolean,
	result: HandoffResult,
	now: number,
): Promise<void> {
	const text = resultText(result);
	if (archived) {
		const model = [{ role: "user" as const, content: [{ type: "text" as const, text }], timestamp: now }];
		await to.admit(tx, { type: "write", entry: { kind: HandoffResultEntry.kind, data: result, model } });
		return;
	}
	const author =
		result.session === null
			? ({ kind: "plugin", plugin: botsPlugin.name, name: result.name } as const)
			: ({ kind: "agent", session: result.session, name: result.name } as const);
	const draft = inputDraft(author, text, [], { kind: HandoffResultEntry.kind, data: result });
	await to.admit(tx, { ...draft, whenBusy: "steer", onAbort: "keep" });
}

async function forget(tx: Tx, start: TaskId): Promise<void> {
	const doc = await tx.doc(OpenDoc);
	doc.open = doc.open.filter((each) => each.start !== start);
}

type Begin =
	| { phase: "look" }
	| { phase: "make"; before: WorkspaceId[]; tries: number }
	| { phase: "send"; session: SessionId; sent: number; tries: number };

const TRIED = "tried";

/**
 * The tasks: `Begin` makes the session, if one is to be made, and sends the brief; `Watch` waits for the end and brings
 * it back. `waiting`: the `Begin`s a tool call of this worker waits for, which hears of them itself.
 */
export function handoffTasks(sources: HandoffSources, waiting: ReadonlySet<TaskId>) {
	const { settings, runtime: worker } = sources;
	const isArchived = (conversation: ConversationId): boolean => {
		const now = settings.value;
		return now?.known === true && now.conversations.get(conversationKey(conversation))?.archived === true;
	};

	const Watch = defineTask<
		Started & { start: TaskId; sent: number },
		{ phase: "look"; wait: number; rests: number },
		null
	>({
		name: botsPlugin.id("handoff-watch"),
		version: 1,
		initial: () => ({ phase: "look", wait: LOOK_MS, rests: 0 }),
		phases: {
			look: async ({ input: { session, name, start, sent }, state }, runtime, context) => {
				const { wait, rests } = state.checkpoint;
				const later = (rests: number) =>
					runtime.commit(
						() => ({
							status: "sleeping",
							checkpoint: { phase: "look", wait: rests > 0 ? LOOK_MS : Math.min(wait * 2, LOOK_MAX_MS), rests },
							until: runtime.now() + (rests > 0 ? LOOK_MS : wait),
						}),
						context,
					);
				const end = async (end: HandoffEnd, text: string) => {
					const to = (await runtime.conversation(runtime.conversationId, context))!;
					await runtime.commit(async (tx) => {
						await forget(tx, start);
						await bring(tx, to, isArchived(to.id), { session, name, end, text }, runtime.now());
						return { status: "terminal", outcome: { status: "completed", result: null } };
					}, context);
				};
				let seen: Awaited<ReturnType<Messaging["answer"]>>;
				try {
					seen = await asAgents(sources, context, (messaging, _objects, root) =>
						messaging.answer({ session, entries: 100 }, root),
					);
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					return refuses(error) ? end("lost", `its answer can't be read (${wordsOf(error)}).`) : later(0);
				}
				const since = seen.answers.filter(({ at }) => at >= sent);
				const ours = since.find(
					({ author }) => author?.kind === "agent" && author.session === worker.value.session,
				);
				const cut = (text: string) =>
					text.length > RESULT_MAX ? `${startOf(text, RESULT_MAX)}…\n(Cut; the session has all of it.)` : text;
				if (ours !== undefined) return end("answered", cut(ours.text));
				if (seen.state === "working") return later(0);
				if (rests + 1 < RESTS) return later(rests + 1);
				// At rest with no answer to the brief: a person may have written in between, and has the answer to both.
				const last = since.at(-1);
				if (last !== undefined) return end("answered", cut(last.text));
				const run = await runOf(session, sources, context);
				if (run.kind === "failed") return end("failed", run.why === "" ? "" : `(${run.why})`);
				return end(run.kind, run.kind === "lost" ? "it is at rest and has given no answer." : "");
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

	const Begin = defineTask<Work, Begin, Started>({
		name: botsPlugin.id("handoff-begin"),
		version: 1,
		initial: () => ({ phase: "look" }),
		phases: {
			// Asked before anything is made, so a refusal leaves no empty session behind.
			look: async ({ input: { project, session, name } }, runtime, context) => {
				try {
					const before = await asAgents(sources, context, async (_messaging, _objects, root) =>
						project === null ? [] : (await sessionsIn(project, root)).map(({ workspace }) => workspace),
					);
					await runtime.commit(
						() => ({
							status: "running",
							checkpoint:
								session === null
									? { phase: "make", before, tries: 0 }
									: { phase: "send", session, sent: runtime.now(), tries: 0 },
						}),
						context,
					);
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					await fail(runtime, context, { session, name }, error);
				}
			},
			// A make can't be asked twice for one session: from the second time on, the one the first time made is looked for.
			make: async ({ input: { project, name }, state }, runtime, context) => {
				const { before, tries } = state.checkpoint;
				try {
					const again = (await runtime.memo<boolean>(TRIED, context)) !== undefined;
					if (!again) await runtime.memo(TRIED, true, context);
					const session = await asAgents(sources, context, async (_messaging, { here }, root) => {
						const made = again
							? (await sessionsIn(project!, root)).find(
									(row) =>
										row.name === name &&
										!before.includes(row.workspace) &&
										row.presence.kind === "present" &&
										row.presence.summary === null,
								)
							: undefined;
						return sessionOf(
							made?.workspace ??
								(await makeWorkspaceAsAgents(here, project!, SessionWorkspace, { name, input: {} }, root)),
						);
					});
					await runtime.commit(
						() => ({
							status: "running",
							checkpoint: { phase: "send", session, sent: runtime.now(), tries: 0 },
						}),
						context,
					);
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					if (refuses(error) || tries >= TRIES) return fail(runtime, context, { session: null, name }, error);
					await runtime.commit(
						() => ({
							status: "sleeping",
							checkpoint: { phase: "make", before, tries: tries + 1 },
							until: runtime.now() + RETRY_MS,
						}),
						context,
					);
				}
			},
			send: async ({ input: { name, brief }, state }, runtime, context) => {
				const { session, sent, tries } = state.checkpoint;
				const message = `${brief}\n\n(Work handed to you by a bot. Your final answer goes back to it by itself: put the result there, and send it no message.)`;
				try {
					// The same call each time: the server places it once.
					await asAgents(sources, context, (messaging, _objects, root) =>
						messaging.send({ session, message, call: `bots-handoff-${runtime.taskId}` }, root),
					);
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					if (refuses(error) || tries >= TRIES) return fail(runtime, context, { session, name }, error);
					await runtime.commit(
						() => ({
							status: "sleeping",
							checkpoint: { phase: "send", session, sent, tries: tries + 1 },
							until: runtime.now() + RETRY_MS,
						}),
						context,
					);
					return;
				}
				const by = (await runtime.conversation(runtime.conversationId, context))!;
				// The call that asked was cut off: its conversation hears here that it worked after all.
				const heard = waiting.has(runtime.taskId);
				const text = `The work was handed to the session “${name}” after all. Its result comes to you here; don't hand it on again.`;
				const model = [
					{ role: "user" as const, content: [{ type: "text" as const, text }], timestamp: runtime.now() },
				];
				await runtime.commit(async (tx) => {
					const open = (await tx.doc(OpenDoc)).open.find(({ start }) => start === runtime.taskId);
					if (open !== undefined) open.session = session;
					const entry = { kind: HandoffEntry.kind, data: { session, name }, ...(heard ? {} : { model }) };
					await by.admit(tx, { type: "write", entry });
					await tx.createTask(
						Watch,
						{ session, name, sent, start: runtime.taskId },
						{ ownership: { kind: "conversation" }, conversationId: runtime.conversationId, background: true },
					);
					return { status: "terminal", outcome: { status: "completed", result: { session, name } } };
				}, context);
			},
		},
		abort: (_task, runtime, context) =>
			runtime.commit(async (tx) => {
				await forget(tx, runtime.taskId);
				return { status: "terminal", outcome: { status: "aborted" } };
			}, context),
	});

	async function fail(
		runtime: TaskRuntime<Work, Begin, Started, object>,
		context: Context,
		{ session, name }: { session: SessionId | null; name: string },
		error: unknown,
	): Promise<void> {
		const text = `${wordsOf(error)}.`;
		const by = (await runtime.conversation(runtime.conversationId, context))!;
		await runtime.commit(async (tx) => {
			await forget(tx, runtime.taskId);
			if (!waiting.has(runtime.taskId))
				await bring(tx, by, isArchived(by.id), { session, name, end: "lost", text }, runtime.now());
			return { status: "terminal", outcome: { status: "failed", error: { message: text } } };
		}, context);
	}
	return { Begin, Watch };
}

/** How session `session`'s last run ended, where the bot's agents may see that. */
async function runOf(
	session: SessionId,
	{ runtime }: HandoffSources,
	context: Context,
): Promise<{ kind: "failed"; why: string } | { kind: "stopped" | "lost" }> {
	try {
		return await runtime.value.host.root(async (root) => {
			const place = withTicks(await root.get(Workspace, { workspace: session }), "present");
			const summary = place && (await until(place.activity, () => true, root))?.summary;
			if (summary?.run === "failed")
				return { kind: "failed", why: typeof summary.reason === "string" ? summary.reason : "" };
			return { kind: summary?.run === "stopped" ? "stopped" : "lost" };
		}, context);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		if (!isChordError(error)) throw error;
		return { kind: "lost" };
	}
}

/**
 * Why conversation `asking` may not hand work on now; `undefined`: it may. Work another session's agent asked for is
 * answered, not handed on, or two bots could keep each other busy for good; so is what the main chat passed to a thread
 * while it was doing such work.
 */
async function refusal(
	open: OpenHarness,
	asking: ConversationId,
	main: ConversationId,
	context: Context,
): Promise<string | undefined> {
	const conversation = (await open.durable.conversation(asking, context))!;
	let handed = 0;
	let cursor: Parameters<typeof conversation.entries>[2];
	do {
		const page = await conversation.entries({ order: "descending" }, 100, cursor, context);
		for (const entry of page.items) {
			if (HandoffEntry.is(entry) && ++handed >= UNATTENDED_MAX)
				return `work was handed on ${UNATTENDED_MAX} times since the person last wrote; tell them how it stands`;
			if (entry.kind !== INPUT_ENTRY) continue;
			const author = inputAuthor(entry);
			if (author?.kind === "person") return undefined;
			if (author?.kind === "agent")
				return "another session's agent asked for this work; answer it instead of handing it on";
			if (author?.kind === "conversation") return asking === main ? undefined : refusal(open, main, main, context);
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return undefined;
}

export const HANDOFF_NAME = "abhi__bots__threads__hand_off";

/** The bot's tool, for its threads and its main chat. */
export const handoffTool = (
	sources: HandoffSources,
	Begin: ReturnType<typeof handoffTasks>["Begin"],
	waiting: Set<TaskId>,
	namespace: { readonly name: string; readonly description: string },
) =>
	defineTool({
		name: HANDOFF_NAME,
		namespace,
		description:
			"Hands work to a session of its own and answers once it is under way: makes the session in a project, or goes on " +
			"in one that is there, and sends it the brief. Its final answer comes to you here, in this conversation, as a " +
			"message: end your turn, never wait or look for it. Needs your role in the project and Agent to agent, as your " +
			"main agent does. A call that was interrupted may have worked: don't repeat it before you are told.",
		parameters: obj({
			project: opt(
				described(
					WorkspaceId,
					"Make the session here: a project's `workspace` from pi__things__workspace__workspaces.",
				),
			),
			session: opt(described(SessionId, "Or go on in this session: its `workspace` from there.")),
			name: described(str({ min: 1, max: 100 }), "The work in a few words: the new session's name."),
			brief: described(
				str({ min: 1, max: 20_000 }),
				"Everything the session needs to do it: it knows nothing of this conversation.",
			),
		}),
		structuredOutputSchema: obj({ session: SessionId, name: str() }),
		execute: async ({ project, session, name, brief }, api, context) => {
			if ((project === undefined) === (session === undefined))
				throw invalid("args", "bots: give a project to make a session in, or a session to go on in");
			const open = (await until(sources.harness, (value) => value !== undefined, context))!;
			const now = await until(sources.settings, (value) => value?.known === true, context);
			if (!now?.known) throw invalid("args", "bots: this chat has ended");
			const asking = api.conversationId;
			const no = await refusal(open, asking, conversationId(now.main as ConversationKey), context);
			if (no !== undefined) throw forbidden(`bots: ${no}`);
			const work: Work = { project: project ?? null, session: session ?? null, name, brief };
			const key = createHash("sha256").update(JSON.stringify(work)).digest("hex");
			const start = await api.commit(async (tx) => {
				const doc = await tx.doc(OpenDoc);
				const same = doc.open.find((each) => each.by === asking && each.key === key);
				if (same === undefined && session !== undefined && doc.open.some((each) => each.session === session))
					throw invalid("args", "bots: that session is already doing work for this bot; wait for its result");
				const id =
					same?.start ??
					(await tx.createTask(Begin, work, {
						ownership: { kind: "conversation" },
						conversationId: asking,
						background: true,
					}));
				if (same === undefined) doc.open.push({ start: id, by: asking, key, session: work.session });
				waiting.add(id);
				return id as TaskId<Started>;
			}, context);
			try {
				const { outcome } = (await api.waitForTask(start, context)).state;
				if (outcome.status === "completed") return answered(outcome.result);
				throw forbidden(outcome.status === "failed" ? outcome.error.message : "bots: it was stopped");
			} finally {
				waiting.delete(start);
			}
		},
	});
