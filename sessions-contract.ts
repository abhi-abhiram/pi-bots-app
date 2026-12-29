// A bot's threads as sessions of their own, in the bot's project beside its main chat.
import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	oneOf,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { botsPlugin } from "./plugin.ts";
import { type FromChat, RequestKey, ThreadText } from "./threads-contract.ts";

/** The most a thread tells the main chat at once. */
export const LINE_MAX = 240;

const Title = str({ min: 1, max: 80 });

/** A thread as the page lists it. `session` is `null` until it is made, `done` false while its start is under way. */
export const BotThread = obj({
	bot: str(),
	title: str(),
	session: union([SessionId, nul()]),
	at: int({ min: 0 }),
	done: bool(),
	/** The start's own key where the reader asked for it: they may go on with it (`resume`). */
	mine: union([RequestKey, nul()]),
});
export type BotThread = Static<typeof BotThread>;

export const Started = obj({ session: SessionId, title: str() });
export type Started = Static<typeof Started>;

/** Starting threads, for the Pi's owners. */
export const BotThreads = botsPlugin.remote("bot-threads", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { threads: arr(BotThread) },
	methods: {
		/** Starts a thread from what the person typed, whatever the bot's main chat is doing. */
		start: method(obj({ session: SessionId, text: ThreadText, request: RequestKey }), Started),
		/** Goes on with a start of this person's own that was cut off; one still under way is waited for. */
		resume: method(obj({ request: RequestKey }), Started),
	},
});

/** What the worker of a bot's chat, or of one of its threads, asks of the server, as that session's agents. */
export const BotWork = botsPlugin.remote("bot-work", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	/** What the session is: a bot's main chat in a project, one of its threads, or neither. */
	state: { is: oneOf("chat", "thread", "none") },
	methods: {
		start: method(obj({ title: Title, text: ThreadText, request: RequestKey }), Started),
		/** Goes on with the starts of the bot's own that were cut off. */
		resume: method(obj({})),
		/** Ends a start that its person stopped the bot in. */
		cancel: method(obj({ request: RequestKey })),
		/** A thread's line to the main chat, once for each `request`. */
		tell: method(obj({ line: str({ min: 1 }), request: RequestKey })),
	},
});

/** A bot's chat or thread on its worker, for the server alone. */
export const ChatSide = botsPlugin.remote("chat-side", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** What a thread starts with: `text`, a template in it filled in, the chat's last messages and its model. */
		begin: method(
			obj({ text: ThreadText }),
			obj({ text: ThreadText, from: union([unknown(), nul()]), model: union([ModelChoice, nul()]) }),
		),
		/** Whether anything was ever said here. */
		used: method(obj({}), bool()),
		/** Settles once this worker knows it is a thread, and so has a thread's tool. */
		joined: method(obj({})),
		/** Writes an entry the agent reads with its next message, starting no run; once for each `request`. */
		write: method(obj({ request: RequestKey, kind: str(), data: unknown(), text: str() })),
	},
});

type ThreadData = { session: SessionId; title: string };
/** In the main chat, where a thread was started: its card. */
export const ThreadCardEntry = botsPlugin.entry<ThreadData>("thread-session");
/** In the main chat, a line from a thread. */
export const ThreadLineEntry = botsPlugin.entry<ThreadData & { line: string }>("thread-line");
/** A thread's first message: what was asked, and the background it came with. */
export const ThreadAskEntry = botsPlugin.entry<{ text: string; from: FromChat | null }>("thread-ask");
