// What the person and the bot said in the main chat, as a thread is given it: a few last messages as background, or a
// topic's messages word for word; and which entries leave the main chat's context with a topic.
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import {
	AssistantEntry,
	type ContextView,
	type EntryId,
	type EntryRecord,
	ToolResultEntry,
	type UserMessage,
} from "@earendil-works/pi-roam/v1/worker";
import { ThreadBackEntry, ThreadLineEntry, ThreadMovedEntry } from "./sessions-contract.ts";
import { OldBackEntry, OldMovedEntry, quote, startOf, ThreadResultEntry } from "./threads-contract.ts";

type Extra = Exclude<UserMessage["content"], string>[number];

/** One message; its text word for word. */
export type Said = {
	readonly entry: EntryId;
	/** `other`: another session's agent, a subagent, a thread or a plugin, by `name`. */
	readonly who: "person" | "bot" | "other";
	readonly name?: string;
	readonly at: number;
	readonly text: string;
	/** What came with it: its images, and what the files and things it mentions held. */
	readonly extras: readonly Extra[];
};

const LAST = 6;
const LAST_EACH_MAX = 1_500;
/** The most a moved topic brings along: about 10,000 tokens. */
export const MOVED_MAX = 40_000;
/** What an image counts for in that, about its tokens. */
const IMAGE_SIZE = 6_000;

/** Whether `entry` starts a turn: a message of anyone, or Durable's own. */
const isInput = (entry: EntryRecord): boolean => inputAuthor(entry) !== undefined || entry.kind === "pi.user";
const callsOf = (entry: EntryRecord): readonly string[] => {
	const message = entry.model?.[0];
	return message?.role === "assistant"
		? message.content.flatMap((part) => (part.type === "toolCall" ? [part.id] : []))
		: [];
};

const ANSWER = /<thread_answer>\n([\s\S]*)\n<\/thread_answer>/;

/** What was said in `entry`, by anyone; nothing for anything else, such as a tool's result. */
export function saidIn(entry: EntryRecord): Said | undefined {
	const message = entry.model?.[0];
	if (message === undefined) return undefined;
	const at = message.timestamp;
	if (message.role === "assistant") {
		if (message.stopReason === "error" || message.stopReason === "aborted") return undefined;
		const text = textOf(message.content);
		return text === "" ? undefined : { entry: entry.id, who: "bot", at, text, extras: [] };
	}
	if (message.role !== "user" || typeof message.content === "string") return undefined;
	const { content } = message;
	if (ThreadResultEntry.is(entry)) {
		const whole = textOf(content);
		const text = ANSWER.exec(whole)?.[1] ?? whole;
		return { entry: entry.id, who: "other", name: entry.data.title, at, text, extras: [] };
	}
	if (ThreadLineEntry.is(entry)) {
		const { title: name, line: text } = entry.data;
		return { entry: entry.id, who: "other", name, at, text, extras: [] };
	}
	const author = inputAuthor(entry);
	if (author === undefined) return undefined;
	const said = saidParts(content, entry);
	// After what was said comes what it mentions.
	const mentioned = said.length === 0 ? [] : content.slice(content.indexOf(said[0]!) + said.length);
	const text = textOf(said);
	const extras = [...said.filter(({ type }) => type === "image"), ...mentioned];
	if (text === "" && extras.length === 0) return undefined;
	return {
		entry: entry.id,
		...(author.kind === "person" ? { who: "person" as const } : { who: "other" as const, name: author.name }),
		at,
		text,
		extras,
	};
}

function textOf(parts: readonly { readonly type: string; readonly text?: string }[]): string {
	const words = parts.flatMap((part) =>
		part.type === "text" ? [part.text ?? ""] : part.type === "image" ? ["[image]"] : [],
	);
	return words.join("\n\n").trim();
}

/** `said` between `before` and `after`, as a message's content, with what came with each message right after it. */
export function quotedWhole(before: string, said: readonly Said[], after: string): Extra[] {
	const parts: Extra[] = [];
	let text = before;
	for (const each of said) {
		text += `${quote(each)}\n\n`;
		for (const extra of each.extras) {
			if (extra.type === "text") {
				text += `(It came with:)\n${extra.text}\n\n`;
				continue;
			}
			parts.push({ type: "text", text }, extra);
			text = "";
		}
	}
	return [...parts, { type: "text", text: text + after }];
}

const sizeOf = ({ text, extras }: Said): number =>
	extras.reduce((size, extra) => size + (extra.type === "text" ? extra.text.length : IMAGE_SIZE), text.length);

/** The entries that moved to a thread and have not come back. */
function movedAway({ entries }: ContextView): ReadonlySet<number> {
	const away = new Set<number>();
	for (const entry of entries) {
		if (ThreadMovedEntry.is(entry)) for (const id of entry.data.drop) away.add(id);
		if (ThreadBackEntry.is(entry)) for (const id of entry.data.drop) away.delete(id);
		// From before, by the entries they changed alone.
		if (OldMovedEntry.is(entry)) for (const { target } of entry.edits ?? []) away.add(target);
		if (OldBackEntry.is(entry)) for (const { target } of entry.edits ?? []) away.delete(target);
	}
	return away;
}

/** The last messages in the main chat's context, a long one cut; not what the bot said between two tool calls. */
export function lastSaid(view: ContextView): Said[] {
	const { entries, contributions } = view;
	const away = movedAway(view);
	const found: Said[] = [];
	for (let at = entries.length - 1; at >= 0 && found.length < LAST; at--) {
		const entry = entries[at]!;
		if (contributions[at]!.length === 0 || away.has(entry.id) || callsOf(entry).length > 0) continue;
		const said = saidIn(entry);
		if (said === undefined || said.who === "other") continue;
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
	/** Those of `drop` a line takes the place of: questions whose answer stays, which no chat may start with. */
	readonly stub: readonly EntryId[];
	/** How many messages, and how many results of tools, leave it. */
	readonly moved: number;
	readonly toolResults: number;
	/** What stays of the turns that moved in part, but was not picked. */
	readonly stayed: readonly EntryId[];
};

/**
 * What moving `picked` does, over the main chat's `entries` (oldest first, those of the answer under way left out) and
 * its context now. A question moved with its answer takes along what the bot said and did in between; of a turn moved
 * in part only what was picked goes, with the results of its calls. A string says why it can't be done.
 */
export function planMove(entries: readonly EntryRecord[], view: ContextView, picked: Picked): Plan | string {
	const away = movedAway(view);
	const inContext = new Set(
		view.entries.filter(({ id }, at) => view.contributions[at]!.length > 0 && !away.has(id)).map(({ id }) => id),
	);
	const share = new Set(picked.share);
	const move = new Set(picked.move.filter((id) => !share.has(id)));
	const turns = turnsOf(entries);
	for (const turn of turns) {
		const talk = turn.filter((entry) => isInput(entry) || saidIn(entry) !== undefined);
		const ends = talk.filter((entry) => isInput(entry) || callsOf(entry).length === 0);
		const answered = ends.some((entry) => !isInput(entry));
		if (answered && ends.every(({ id }) => move.has(id)))
			for (const { id } of talk) if (!share.has(id) && !away.has(id)) move.add(id);
	}
	const wanted = new Set([...move, ...share]);
	const said = entries.flatMap((entry) => (wanted.has(entry.id) ? (saidIn(entry) ?? []) : []));
	const known = new Set<number>(said.map(({ entry }) => entry));
	const unknown = [...wanted].filter((id) => !known.has(id));
	if (unknown.length > 0)
		return `no message in this chat from before the answer you are giving: ${unknown.join(", ")}`;
	const gone = [...wanted].filter((id) => away.has(id));
	if (gone.length > 0) return `already moved to a thread: ${gone.join(", ")}`;

	const given: Said[] = [];
	let room = MOVED_MAX;
	for (const each of said.toReversed()) {
		if (sizeOf(each) > room) break;
		room -= sizeOf(each);
		given.unshift(each);
	}
	if (given.length === 0) return `the newest of them alone is over ${MOVED_MAX} characters`;
	const kept = new Set<number>(given.map(({ entry }) => entry));
	const moving = new Set([...move].filter((id) => kept.has(id)));

	const drop: EntryId[] = [];
	const stub: EntryId[] = [];
	const stayed: EntryId[] = [];
	const inTurns = new Set<number>();
	for (const turn of turns) {
		for (const { id } of turn) inTurns.add(id);
		const here = turn.filter(({ id }) => inContext.has(id));
		const talk = here.filter((entry) => isInput(entry) || saidIn(entry) !== undefined);
		if (!talk.some(({ id }) => moving.has(id))) continue;
		const calls = new Set(here.filter(({ id }) => moving.has(id)).flatMap(callsOf));
		const whole = talk.every(({ id }) => moving.has(id));
		const goes = ({ id, model }: EntryRecord): boolean => {
			const message = model?.[0];
			return whole || moving.has(id) || (message?.role === "toolResult" && calls.has(message.toolCallId));
		};
		const leaving = here.filter(goes);
		drop.push(...leaving.map(({ id }) => id));
		const next = here.find((entry) => !goes(entry) && !ToolResultEntry.is(entry));
		const question = leaving.find(isInput);
		if (next !== undefined && AssistantEntry.is(next) && question !== undefined) stub.push(question.id);
		stayed.push(...talk.filter((entry) => !goes(entry) && !share.has(entry.id)).map(({ id }) => id));
	}
	// What threads reported belongs to no turn.
	for (const { entry } of given)
		if (moving.has(entry) && inContext.has(entry) && !inTurns.has(entry)) drop.push(entry);
	const out = new Set<number>(drop);
	return {
		given,
		leftOut: said.length - given.length,
		drop,
		stub,
		moved: given.filter(({ entry }) => out.has(entry)).length,
		toolResults: entries.filter((entry) => out.has(entry.id) && ToolResultEntry.is(entry)).length,
		stayed,
	};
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
