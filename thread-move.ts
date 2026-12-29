// Moving a topic of the main chat to a thread, and back. Nothing is deleted: Durable leaves entries out of the model's
// context through an entry with `edits`, the newest edit of an entry deciding, and the transcript shows them as ever.
//
// Such an entry lands only while the chat is quiet: neither answering, so no answer changes under way, nor writing a
// summary, which would have read the chat before the edits and take their place after them.
import { arr, type Context, described, int, invalid, obj, opt, type SessionId, str } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	type EntryId,
	LiveDoc,
	type ToolExecutionApi,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { THREADS_NAMESPACE, type ThreadBackEntry, ThreadMovedEntry, ThreadStayedEntry } from "./sessions-contract.ts";
import { quotedWhole, type Said, saidIn } from "./thread-talk.ts";
import { type OldBackEntry, OldMovedEntry } from "./threads-contract.ts";

/** How long to wait for a summary being written before looking again. */
export const QUIET_MS = 500;

export async function isQuiet(tx: Tx, chat: ConversationId): Promise<boolean> {
	const live = await tx.doc(LiveDoc, chat);
	return live.run === undefined && (live.compactions ?? []).length === 0;
}

const userMessage = (text: string, now: number) => ({
	role: "user" as const,
	content: [{ type: "text" as const, text }],
	timestamp: now,
});

/** `count` messages left the chat for the thread, which was given `copied`; `drop` is all that moved. */
export type Moved = {
	readonly session: SessionId;
	readonly title: string;
	readonly count: number;
	readonly copied: number;
	readonly drop: EntryId[];
};

/** What takes `near` out of the chat's context, a line in the place of those in `stub`, and says so there. */
export function movedEntry(moved: Moved, near: readonly EntryId[], stub: readonly EntryId[], now: number) {
	const { title, count } = moved;
	const line =
		count === 0
			? `Messages of this chat were copied to the thread “${title}”, which goes on with them; they stay here too. For your information; don't answer this.`
			: `A topic moved from this chat to the thread “${title}”: go on with it there, not here. An earlier summary may still mention it. For your information; don't answer this.`;
	const placed = [userMessage(`(This moved to the thread “${title}”.)`, now)];
	return {
		type: "write" as const,
		entry: {
			kind: ThreadMovedEntry.kind,
			data: moved,
			model: [userMessage(line, now)],
			edits: near.map((target) =>
				stub.includes(target)
					? { target, action: "replace" as const, messages: placed }
					: { target, action: "omit" as const },
			),
		},
	};
}

/** The ids in `drop` that no summary has replaced in chat `chat`: only those an edit reaches. */
export async function inReach(tx: Tx, chat: ConversationId, drop: readonly EntryId[]): Promise<EntryId[]> {
	const from = (await tx.latestHeadMarker(chat))?.head ?? 0;
	return drop.filter((id) => id >= from);
}

/** The same for a thread beside the chat, as the version before wrote it. */
export async function oldMovedEntry(
	tx: Tx,
	chat: ConversationId,
	moved: { readonly conversation: ConversationKey; readonly title: string; readonly count: number },
	drop: readonly EntryId[],
	now: number,
) {
	const line = `A topic moved from this chat to the thread “${moved.title}”: go on with it there, not here. An earlier summary may still mention it. For your information; don't answer this.`;
	const near = await inReach(tx, chat, drop);
	return {
		type: "write" as const,
		entry: {
			kind: OldMovedEntry.kind,
			data: moved,
			model: [userMessage(line, now)],
			edits: near.map((target) => ({ target, action: "omit" as const })),
		},
	};
}

/** An entry that says that a topic is back: of a thread that is a session, or of one beside the chat. */
export type BackAs =
	| {
			readonly kind: typeof ThreadBackEntry.kind;
			readonly data: { session: SessionId; title: string; drop: EntryId[] };
	  }
	| { readonly kind: typeof OldBackEntry.kind; readonly data: { conversation: ConversationKey; title: string } };

/**
 * The entry `as` that brings `drop` back: each to its place, as it was; those a summary has left behind since, which no edit
 * reaches, as text. `mark` is the entry that took them out, whose line goes.
 */
export async function backEntry(
	tx: Tx,
	chat: ConversationId,
	as: BackAs,
	drop: readonly EntryId[],
	mark: EntryId,
	now: number,
) {
	const near = new Set(await inReach(tx, chat, [mark, ...drop]));
	const edits = [];
	const behind: Said[] = [];
	for (const id of drop) {
		const entry = await tx.entry(id);
		if (entry === undefined) continue;
		if (near.has(id)) edits.push({ target: id, action: "replace" as const, messages: entry.model ?? [] });
		else behind.push(...[saidIn(entry) ?? []].flat());
	}
	const back = `The topic of the thread “${as.data.title}” is back in this chat. The thread is still there, and may have gone on. For your information; don't answer this.`;
	const content =
		behind.length === 0
			? [{ type: "text" as const, text: back }]
			: quotedWhole(`${back}\n\n<messages>\n`, behind, "</messages>");
	return {
		type: "write" as const,
		entry: {
			...as,
			model: [{ role: "user" as const, content, timestamp: now }],
			edits: [...(near.has(mark) ? [{ target: mark, action: "omit" as const }] : []), ...edits],
		},
	};
}

const EntryIds = arr(int({ min: 1 }), { max: 300 });

export type Move = {
	readonly title: string;
	readonly messages: readonly number[];
	readonly shared: readonly number[];
	readonly note: string;
	readonly task: string | undefined;
};
export type MoveDone = {
	thread: string;
	moved: number;
	copied: number;
	leftOut: number;
	stayed: number[];
	toolResults: number;
};

/** Says that a topic stays: the bot had said that it moves. */
export const stayedEntry = (title: string, why: string, now: number) => ({
	type: "write" as const,
	entry: {
		kind: ThreadStayedEntry.kind,
		data: { title, why },
		model: [
			userMessage(
				`The topic “${title}” did not move to a thread and is still in this chat: ${why}. For your information; don't answer this.`,
				now,
			),
		],
	},
});

/** The bot's tool: it picks the messages, `move` does the rest. */
export const moveTool = (move: (args: Move, api: ToolExecutionApi, context: Context) => Promise<MoveDone>) =>
	defineTool({
		name: `${THREADS_NAMESPACE.name}__move`,
		namespace: THREADS_NAMESPACE,
		scope: "main",
		description:
			"Moves a topic of this chat to a new thread, only when the person asks for it. First find every message about it, " +
			"theirs, yours, and what other agents and threads reported, anywhere in this chat; entry ids come from pi__context__tools__search and " +
			'pi__context__tools__read (`{ mode: "range", from: 1, limit: 50 }`, then its `next` as `cursor`). The thread starts ' +
			"with those messages word for word, their files and images, and your note, and they leave this chat's context once " +
			"you have answered; the person still sees them here and can undo it. Results of tools don't go along, though they " +
			"leave with a question and answer that move: put what matters of them in the note.",
		parameters: obj({
			title: described(str({ min: 1, max: 60 }), "The topic, in a few words."),
			messages: described(EntryIds, "Entry ids of the messages about this topic alone."),
			shared: opt(
				described(EntryIds, "Entry ids of messages also about something else: copied, and they stay here too."),
			),
			note: described(
				str({ min: 1, max: 2_000 }),
				"What is decided and what is open, short, with what matters of tool results.",
			),
			task: opt(
				described(
					str({ min: 1, max: 10_000 }),
					"What the person asked to be done there now, if anything; left out, the thread waits for them.",
				),
			),
		}),
		structuredOutputSchema: obj({
			thread: described(str(), "The thread's name."),
			moved: described(int({ min: 0 }), "How many messages leave this chat's context."),
			copied: described(int({ min: 0 }), "How many messages the thread starts with."),
			leftOut: described(int({ min: 0 }), "How many of the oldest did not fit: they stay here."),
			stayed: described(
				arr(int({ min: 1 })),
				"Entry ids you did not name in the same questions and answers: they stay here.",
			),
			toolResults: described(
				int({ min: 0 }),
				"How many tool results leave this chat's context; the thread has none of them.",
			),
		}),
		execute: async ({ title, messages, shared = [], note, task }, api, context) => {
			if (messages.length + shared.length === 0) throw invalid("args", "bots: name the messages to move");
			return answered(await move({ title, messages, shared, note, task }, api, context));
		},
	});
