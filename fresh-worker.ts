// Starts a bot's main chat afresh, on its session's worker.
//
// The plugin asks the bot to save, as an input that starts a run. When that run answered and the memory is committed, a
// task of the run writes `DayEntry`, whose `head` begins the bot's context anew. Durable places that write as the run
// ends and before anything queued, so nothing comes between, and what is above it stays in the transcript.
import {
	allow,
	type Context,
	constant,
	contribute,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	reportError,
	SessionRequests,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId, drawnInput, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineExtension,
	defineTask,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	hookTask,
	InboxDoc,
	LiveDoc,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { isSaved } from "./folder.ts";
import { DayEntry, FreshStarter, type SaveData, SaveEntry } from "./fresh-contract.ts";
import { dayText, failedToSave, isBound, SAVE_TEXT, sinceOf, textOf } from "./fresh-talk.ts";
import { QUIET_MS } from "./fresh-times.ts";
import { botsPlugin } from "./plugin.ts";

const dayRequest = (day: string) => `${botsPlugin.name}:new-day:${day}`;
const saveRequest = (day: string, attempt: number) => `${botsPlugin.name}:save-day:${day}:${attempt}`;

/** The entries from the newest bound on, oldest first. */
async function sinceBound(tx: Tx, conversation: ConversationId): Promise<EntryRecord[]> {
	const found: EntryRecord[] = [];
	let cursor: Parameters<typeof tx.scanEntries>[2];
	do {
		const page = await tx.scanEntries({ conversationId: conversation, order: "descending" }, 50, cursor);
		for (const entry of page.items) {
			found.push(entry);
			if (isBound(entry)) return found.reverse();
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return found.reverse();
}

type Began = SaveData & { readonly first: EntryId; readonly answer: EntryId };

/** Begins the new day, unless the memory isn't saved or someone said something meanwhile: then the chat stays as it is. */
const BeginDay = defineTask<Began, { phase: "begin" }, null>({
	name: botsPlugin.id("begin-day"),
	version: 1,
	initial: () => ({ phase: "begin" }),
	phases: {
		begin: async ({ input: { day, memory, first, answer } }, runtime, context) => {
			const saved = await isSaved(memory).catch((error: unknown) => {
				context.abortSignal?.throwIfAborted();
				reportError("bots: could not tell whether a memory is saved", error, context);
				return false;
			});
			const chat = (await runtime.conversation(runtime.conversationId, context))!;
			await runtime.commit(async (tx) => {
				const entries = await sinceBound(tx, chat.id);
				const { items } = await tx.doc(InboxDoc, chat.id);
				const message = entries.find(({ id }) => id === answer)?.model?.[0];
				const open = message?.role === "assistant" && message.stopReason === "stop" ? textOf(message.content) : "";
				const spoken = entries.some((entry) => entry.id > first && isBound(entry));
				if (saved && !spoken && !failedToSave(open) && !items.some(({ mode }) => mode !== "write")) {
					const text = dayText(day, open, sinceOf(entries).news);
					await chat.admit(tx, {
						type: "write",
						requestId: dayRequest(day),
						entry: {
							kind: DayEntry.kind,
							data: { day },
							head: "self",
							model: [{ role: "user", content: [{ type: "text", text }], timestamp: runtime.now() }],
						},
					});
				}
				return { status: "terminal", outcome: { status: "completed", result: null } };
			}, context);
		},
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

const FRESH_START = defineExtension({
	name: botsPlugin.id("fresh-start"),
	tasks: [BeginDay],
	hooks: [
		hook(GenerationTask, {
			afterRun: async ({ first, answer }, api, context) => {
				const entry = await api.entry(first, context);
				if (entry?.kind !== SaveEntry.kind) return undefined;
				// Only `ask` below writes this kind.
				const { day, memory } = drawnInput(entry)!.data as SaveData;
				return { tasks: [hookTask(BeginDay, { day, memory, first, answer })] };
			},
		}),
	],
});

export function serveFreshStarter(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, botsPlugin.id("fresh-start"), (self) => self.contribute(HarnessPlugins, [FRESH_START]));
	host.serve(
		FreshStarter,
		({ session }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const requests = self.get(SessionRequests, { session });
			const asksSomeone = async (ctx: Context) =>
				(await requests.page({ closed: false, limit: 1 }, ctx)).rows.length > 0;
			return {
				ask: async ({ day, attempt, memory, now }, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					await open.ready(ctx);
					const known = await until(settings, (value) => value !== undefined, ctx);
					if (open.closing || !known?.known || known.ended) throw invalid("args", "bots: this chat has ended");
					const chat = (await open.durable.conversation(conversationId(known.main), ctx))!;
					const others = [...known.conversations].flatMap(([key, { name }]) =>
						name === undefined ? [] : [conversationId(key)],
					);
					const waits = await asksSomeone(ctx);
					const answer = await chat.commit(async (tx) => {
						if ((await tx.submissionByRequest(chat.id, dayRequest(day))) !== undefined) return "done";
						for (const id of [chat.id, ...others])
							if ((await tx.doc(LiveDoc, id)).run !== undefined) return "busy";
						if (attempt === null) return "ended";
						const requestId = saveRequest(day, attempt);
						// Asked before, but its answer was lost.
						if ((await tx.submissionByRequest(chat.id, requestId)) !== undefined) return "started";
						const { said, at } = sinceOf(await sinceBound(tx, chat.id));
						if (!said) return "nothing";
						if (waits || now - at < QUIET_MS || (await tx.doc(InboxDoc, chat.id)).items.length > 0) return "busy";
						const author = { kind: "plugin", plugin: botsPlugin.name, name: "Bots" } as const;
						const drawn = { kind: SaveEntry.kind, data: { day, memory } };
						await chat.admit(tx, {
							...inputDraft(author, SAVE_TEXT, [], drawn),
							onAbort: "withdraw",
							whenBusy: "reject",
							requestId,
						});
						return "started";
					}, ctx);
					return { answer };
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("bots: the server alone starts a day")),
		},
	);
}
