// A bot's threads: subagents of its session, which work beside its main chat.

import type { EntryId } from "@earendil-works/pi-durable";
import {
	arr,
	bool,
	int,
	method,
	obj,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { botsPlugin } from "./plugin.ts";

export const ThreadText = str({ min: 1, max: 40_000 });

/** One start as the page asked for it, the same at each try, so that none makes a second thread. */
export const RequestKey = str({ min: 1, max: 100 });

/** Starts threads on the bot's worker. For the server alone, which decided that the person may (`Bots.startThread`). */
export const ThreadStarter = botsPlugin.remote("thread-starter", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		start: method(
			obj({ text: ThreadText, request: RequestKey, person: PersonId, name: str() }),
			obj({ conversation: ConversationKey, title: str() }),
		),
		/** Brings back what moved to a thread; `entry` is the one that took it out. Nothing when it is back already. */
		undoMove: method(obj({ conversation: ConversationKey, entry: int<EntryId>({ min: 1 }) })),
		/** Whether what moved to a thread came back, or is about to. */
		undone: method(obj({ conversation: ConversationKey }), bool()),
	},
});

/** A thread something was said in: `entry` the message, `line` its words around the match. */
export const ThreadHit = obj({ conversation: ConversationKey, entry: int({ min: 1 }), line: str() });
export type ThreadHit = Static<typeof ThreadHit>;

export const ThreadSearch = botsPlugin.remote("thread-search", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** The threads all of the words were said in, archived ones too; `titlesOnly`: there is no index to ask. */
		search: method(obj({ query: str({ min: 1, max: 200 }) }), obj({ hits: arr(ThreadHit), titlesOnly: bool() })),
	},
	ticks: { read: { gives: ["search"] } },
});

type ThreadData = { conversation: ConversationKey; title: string };
/** In the main chat, where a person started a thread: its card. */
export const ThreadEntry = botsPlugin.entry<ThreadData>("thread");
/** In the main chat, what a thread answered: the bot reads it there, the person on the thread's card. */
export const ThreadResultEntry = botsPlugin.entry<ThreadData>("thread-result");
/** In the main chat, where `count` messages left its context for a thread, which was given `copied`. */
export const ThreadMovedEntry = botsPlugin.entry<ThreadData & { count: number; copied?: number }>("thread-moved");
/** In the main chat, where those messages came back to its context. */
export const ThreadBackEntry = botsPlugin.entry<ThreadData>("thread-back");

/** What a thread starts with from the main chat: messages as background, or a topic's own (`moved`) with a note on it. */
export type FromChat = {
	moved: boolean;
	/** `name`: of another agent, a thread or a plugin. */
	messages: { who: "person" | "bot" | "other"; name?: string; at: number; text: string }[];
	leftOut: number;
	note: string;
};
export const FromChatEntry = botsPlugin.entry<FromChat>("from-chat");

/** Whether session `session` is a bot's chat; for its own worker. */
export const BotChat = botsPlugin.remote("bot-chat", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { bot: bool() },
});

/** The start of `text`, at most `max` long and never cut inside a character: half an emoji is changed on its way. */
export const startOf = (text: string, max: number): string => {
	if (text.length <= max) return text;
	const whole = new Intl.Segmenter().segment(text).containing(max)?.index ?? 0;
	// Where one character is longer than that, its first code points.
	return whole > 0 ? text.slice(0, whole) : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
};

export const oneLine = (text: string, max: number): string => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > max ? `${startOf(line, max - 1).trimEnd()}…` : line;
};
