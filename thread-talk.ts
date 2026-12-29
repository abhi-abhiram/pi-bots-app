// What the person and the bot said in the main chat, as a thread is given it: a few last messages as background, or a
// topic's messages word for word; and which entries leave the main chat's context with a topic.
import { INPUT_ENTRY, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	AssistantEntry,
	type ContextView,
	type EntryId,
	type EntryRecord,
	ToolResultEntry,
} from "@earendil-works/pi-roam/v1/worker";
import { startOf } from "./threads-contract.ts";

/** One message of the person or the bot; its text word for word. */
export type Said = {
	readonly entry: EntryId;
	readonly who: "person" | "bot";
	readonly at: number;
	readonly text: string;
};

const LAST = 6;
const LAST_EACH_MAX = 1_500;
/** The most a moved topic brings along: about 10,000 tokens. */
export const MOVED_MAX = 40_000;

const isInput = ({ kind }: EntryRecord): boolean => kind === INPUT_ENTRY || kind === "pi.user";
const callsOf = (entry: EntryRecord): readonly string[] => {
	const message = entry.model?.[0];
	return message?.role === "assistant"
		? message.content.flatMap((part) => (part.type === "toolCall" ? [part.id] : []))
		: [];
};

/** What a person or the bot said in `entry`; nothing for anything else, such as a tool's result or another agent's words. */
export function saidIn(entry: EntryRecord): Said | undefined {
	const message = entry.model?.[0];
	const person = message?.role === "user" && entry.kind === INPUT_ENTRY && inputAuthor(entry)?.kind === "person";
	const bot = message?.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted";
	if (message === undefined || !(person || bot)) return undefined;
	type Part = { readonly type: string; readonly text?: string };
	const { content } = message;
	const parts: readonly Part[] =
		typeof content === "string"
			? [{ type: "text", text: content }]
			: person
				? saidParts<Part>(content, entry)
				: content;
	const words = parts.flatMap((part) =>
		part.type === "text" ? [part.text ?? ""] : part.type === "image" ? ["[image]"] : [],
	);
	const text = words.join("\n\n").trim();
	return text === "" ? undefined : { entry: entry.id, who: person ? "person" : "bot", at: message.timestamp, text };
}

export const quoted = (said: readonly Omit<Said, "entry">[]): string =>
	said.map(({ who, text }) => `${who === "person" ? "Person" : "You"}: ${text}`).join("\n\n");

/** The last messages in the main chat's context, a long one cut; not what the bot said between two tool calls. */
export function lastSaid({ entries, contributions }: ContextView): Said[] {
	const found: Said[] = [];
	for (let at = entries.length - 1; at >= 0 && found.length < LAST; at--) {
		const said =
			contributions[at]!.length > 0 && callsOf(entries[at]!).length === 0 ? saidIn(entries[at]!) : undefined;
		if (said === undefined) continue;
		const text = said.text.length > LAST_EACH_MAX ? `${startOf(said.text, LAST_EACH_MAX)}… (cut)` : said.text;
		found.unshift({ ...said, text });
	}
	return found;
}

export type Picked = { readonly move: readonly number[]; readonly share: readonly number[] };
export type Plan = {
	/** What the thread is given, the oldest first. */
	readonly given: readonly Said[];
	/** How many picked messages were too much for it, the oldest: they stay in the chat. */
	readonly leftOut: number;
	/** The entries that leave the main chat's context. */
	readonly drop: readonly EntryId[];
};

/**
 * What moving `picked` does, over the main chat's `entries` (oldest first, those of the answer under way left out) and
 * its context now. A turn moved whole takes its tool calls and results along; of one moved in part only what was picked
 * goes, with the results of its calls. A string says why it can't be done.
 */
export function planMove(entries: readonly EntryRecord[], view: ContextView, picked: Picked): Plan | string {
	const inContext = new Set(view.entries.filter((_, at) => view.contributions[at]!.length > 0).map(({ id }) => id));
	const omitted = new Set<number>();
	for (const entry of view.entries)
		for (const { target, action } of entry.edits ?? [])
			if (action === "omit") omitted.add(target);
			else omitted.delete(target);
	const wanted = new Set([...picked.move, ...picked.share]);
	const said = entries.flatMap((entry) => (wanted.has(entry.id) ? (saidIn(entry) ?? []) : []));
	const known = new Set<number>(said.map(({ entry }) => entry));
	const unknown = [...wanted].filter((id) => !known.has(id));
	if (unknown.length > 0)
		return `no message of the person or of yours in this chat, from before the answer you are giving: ${unknown.join(", ")}`;
	const gone = [...wanted].filter((id) => omitted.has(id));
	if (gone.length > 0) return `already moved to a thread: ${gone.join(", ")}`;

	const given: Said[] = [];
	let room = MOVED_MAX;
	for (const each of said.toReversed()) {
		if (each.text.length > room) break;
		room -= each.text.length;
		given.unshift(each);
	}
	if (given.length === 0) return `the newest of them alone is over ${MOVED_MAX} characters`;
	const kept = new Set<number>(given.map(({ entry }) => entry));
	const moving = new Set(picked.move.filter((id) => kept.has(id) && !picked.share.includes(id)));

	const drop: EntryId[] = [];
	for (const turn of turnsOf(entries)) {
		const here = turn.filter(({ id }) => inContext.has(id));
		const talk = here.filter((entry) => isInput(entry) || saidIn(entry) !== undefined);
		if (talk.length > 0 && talk.every(({ id }) => moving.has(id))) {
			drop.push(...here.map(({ id }) => id));
			continue;
		}
		const moved = here.filter(({ id }) => moving.has(id));
		const calls = new Set(moved.flatMap(callsOf));
		for (const entry of here) {
			const message = entry.model?.[0];
			if (moving.has(entry.id) || (message?.role === "toolResult" && calls.has(message.toolCallId)))
				drop.push(entry.id);
		}
	}
	return { given, leftOut: said.length - given.length, drop };
}

/** `entries` by turn: what was asked, up to the answer to it. Entries of other kinds belong to none. */
function turnsOf(entries: readonly EntryRecord[]): EntryRecord[][] {
	const turns: EntryRecord[][] = [];
	let answered = true;
	for (const entry of entries) {
		const assistant = AssistantEntry.is(entry);
		if (!assistant && !isInput(entry) && !ToolResultEntry.is(entry)) continue;
		if (turns.length === 0 || (answered && isInput(entry))) {
			turns.push([]);
			answered = false;
		}
		turns.at(-1)!.push(entry);
		if (assistant) answered = callsOf(entry).length === 0;
	}
	return turns;
}
