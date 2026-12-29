// Moving a topic of the main chat to a thread, and back. Nothing is deleted: Durable leaves entries out of the model's
// context through an entry with `edits`, the newest edit of an entry deciding, and the transcript shows them as ever.
//
// Such an entry lands only while the chat is quiet: neither answering, so no answer changes under way, nor writing a
// summary, which would have read the chat before the edits and take their place after them.
import { arr, type Context, described, int, invalid, obj, opt, str } from "@earendil-works/pi-roam/v1";
import {
	type ConversationId,
	type EntryId,
	LiveDoc,
	type ToolExecutionApi,
	type Tx,
} from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { quoted, type Said, saidIn } from "./thread-talk.ts";
import { ThreadBackEntry, ThreadMovedEntry } from "./threads-contract.ts";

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

type Moved = { readonly conversation: string; readonly title: string; readonly count: number };

/** The entry that takes `drop` out of the chat's context, and leaves a line in their place. */
export async function movedEntry(tx: Tx, chat: ConversationId, moved: Moved, drop: readonly EntryId[], now: number) {
	const from = (await tx.latestHeadMarker(chat))?.head ?? 0;
	const line = `A topic moved from this chat to the thread “${moved.title}”: go on with it there, not here. An earlier summary may still mention it. For your information; don't answer this.`;
	return {
		type: "write" as const,
		entry: {
			kind: ThreadMovedEntry.kind,
			data: moved,
			model: [userMessage(line, now)],
			// Those a summary has replaced since are out already.
			edits: drop.filter((id) => id >= from).map((target) => ({ target, action: "omit" as const })),
		},
	};
}

/**
 * The entry that brings `drop` back: each to its place, as it was; those a summary has left behind since, which no edit
 * reaches, as text. `mark` is the entry that took them out, whose line goes.
 */
export async function backEntry(
	tx: Tx,
	chat: ConversationId,
	{ conversation, title }: Omit<Moved, "count">,
	drop: readonly EntryId[],
	mark: EntryId,
	now: number,
) {
	const from = (await tx.latestHeadMarker(chat))?.head ?? 0;
	const edits = [];
	const behind: Said[] = [];
	for (const id of drop) {
		const entry = await tx.entry(id);
		if (entry === undefined) continue;
		if (id >= from) edits.push({ target: id, action: "replace" as const, messages: entry.model ?? [] });
		else behind.push(...[saidIn(entry) ?? []].flat());
	}
	const back = `The topic of the thread “${title}” is back in this chat. The thread is still there, and may have gone on. For your information; don't answer this.`;
	const text = behind.length === 0 ? back : `${back}\n\n<messages>\n${quoted(behind)}\n</messages>`;
	return {
		type: "write" as const,
		entry: {
			kind: ThreadBackEntry.kind,
			data: { conversation, title },
			model: [userMessage(text, now)],
			edits: [...(mark >= from ? [{ target: mark, action: "omit" as const }] : []), ...edits],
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
export type MoveDone = { thread: string; moved: number; copied: number; leftOut: number };

export const MOVE_NAMESPACE = {
	name: "abhi__bots__threads",
	description: "Move a topic of this chat, with its messages, to a thread of its own when the person asks for that.",
};

/** The bot's tool: it picks the messages, `move` does the rest. */
export const moveTool = (move: (args: Move, api: ToolExecutionApi, context: Context) => Promise<MoveDone>) =>
	defineTool({
		name: `${MOVE_NAMESPACE.name}__move`,
		namespace: MOVE_NAMESPACE,
		scope: "main",
		description:
			"Moves a topic of this chat to a new thread, only when the person asks for it. First find every message about it, " +
			"theirs and yours, anywhere in this chat; entry ids come from pi__context__tools__search and " +
			'pi__context__tools__read (`{ mode: "range", from: 1, limit: 50 }`, then its `next` as `cursor`). The thread starts ' +
			"with those messages word for word and your note, and they leave this chat's context once you have answered; the " +
			"person still sees them here and can undo it.",
		parameters: obj({
			title: described(str({ min: 1, max: 60 }), "The topic, in a few words."),
			messages: described(EntryIds, "Entry ids of the messages about this topic alone."),
			shared: opt(
				described(EntryIds, "Entry ids of messages also about something else: copied, and they stay here too."),
			),
			note: described(str({ min: 1, max: 2_000 }), "What is decided and what is open, short."),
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
		}),
		execute: async ({ title, messages, shared = [], note, task }, api, context) => {
			if (messages.length + shared.length === 0) throw invalid("args", "bots: name the messages to move");
			return answered(await move({ title, messages, shared, note, task }, api, context));
		},
	});
