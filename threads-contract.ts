// A bot's threads: subagents of its session, which work beside its main chat.
import { method, obj, PersonId, Session, SessionId, str } from "@earendil-works/pi-roam/v1";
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
	},
});

type ThreadData = { conversation: ConversationKey; title: string };
/** In the main chat, where a person started a thread: its card. */
export const ThreadEntry = botsPlugin.entry<ThreadData>("thread");
/** In the main chat, what a thread answered: the bot reads it there, the person on the thread's card. */
export const ThreadResultEntry = botsPlugin.entry<ThreadData>("thread-result");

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
