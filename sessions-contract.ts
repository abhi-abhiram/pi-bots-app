// A bot's threads as sessions of their own, in the bot's project beside its main chat.
import {
	arr,
	bool,
	described,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	unknown,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { Missing, Reached } from "./access.ts";
import { botsPlugin } from "./plugin.ts";
import { type FromChat, RequestKey, ThreadText } from "./threads-contract.ts";

/** The dialog with a thread's access; its piece is the thread's session. */
export const AccessRoute = botsPlugin.modalRoute("access");

/** How a thread is told what it is, before its first message. */
export const THREAD_INTRO =
	"You work in a thread: a chat of its own beside your main chat, with the same memory. The person reads and answers you " +
	"here; the main chat does not see it. When there is a result the main chat should know, tell it in one short line with " +
	"abhi__bots__thread__tell.";

/** The bot's tools for its threads. */
export const THREADS_NAMESPACE = {
	name: "abhi__bots__threads",
	description: "Threads beside this chat: start one for longer work, or move a topic of this chat to one.",
};

/** The most a thread tells the main chat at once. */
export const LINE_MAX = 240;

const Title = str({ min: 1, max: 80 });

/**
 * Why a thread waits; `null` where it doesn't. It has `more` access than its bot, which it may not give up itself; or its
 * access can't be compared, as the bot's `chat` is archived or gone, or can't be read (`unread`).
 */
export const Held = union([nul(), oneOf("more", "chat", "unread")]);
export type Held = Static<typeof Held>;

/** A thread as the page lists it. `session` is `null` until it is made, `done` false while its start is under way. */
export const BotThread = obj({
	bot: str(),
	title: str(),
	session: union([SessionId, nul()]),
	at: int({ min: 0 }),
	done: bool(),
	/** The start's own key where the reader asked for it: they may go on with it (`resume`). */
	mine: union([RequestKey, nul()]),
	/** The bot's roles it did not get. */
	missing: arr(Missing),
	held: Held,
	/** Rises with each change the plugin made to its access. */
	changes: int({ min: 0 }),
});
export type BotThread = Static<typeof BotThread>;

export const Started = obj({
	session: SessionId,
	title: str(),
	missing: described(arr(Missing), "Your roles that you may not pass on: the thread does not have them."),
});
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
		/** Forgets the threads of a bot whose sessions were deleted for good. */
		tidy: method(obj({ bot: str() })),
		/** Brings back what `entry` of a main chat moved to a thread; the thread keeps its copy. */
		undoMove: method(obj({ session: SessionId, entry: int({ min: 1 }) })),
		/** Whether that came back, or is about to. */
		moveUndone: method(obj({ session: SessionId, entry: int({ min: 1 }) }), bool()),
		/** The roles a thread has outside its bot's project. */
		access: method(obj({ session: SessionId }), arr(Missing)),
		/** Takes back a thread's role at `workspace`, or every one, as the caller. */
		takeBack: method(obj({ session: SessionId, workspace: union([WorkspaceId, nul()]) })),
		/** Takes from a thread what its bot doesn't have, as the caller. */
		lower: method(obj({ session: SessionId })),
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
		/** Starts a thread with a topic's messages (`parts`, as its model reads them), and `task` where there is one. */
		startMoved: method(
			obj({ title: Title, request: RequestKey, parts: arr(unknown()), from: unknown(), task: opt(ThreadText) }),
			Started,
		),
		/** Goes on with the starts of the bot's own that were cut off. */
		resume: method(obj({})),
		/** Ends a start that its person stopped the bot in. */
		cancel: method(obj({ request: RequestKey })),
		/**
		 * Whether a thread may go on: it has no more access than its bot, over all it reaches. What is more, its agents give
		 * up as far as they may; what they may not, a person takes back (`BotThreads.lower`).
		 */
		check: method(obj({}), bool()),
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
		/** The places its agents reach. */
		places: method(obj({}), arr(Reached)),
		/** Settles once this worker knows, for good, that it is a thread: it has a thread's tool, and checks its access. */
		joined: method(obj({})),
		/** Writes an entry the agent reads with its next message, starting no run; once for each `request`. */
		write: method(obj({ request: RequestKey, kind: str(), data: unknown(), parts: arr(unknown()) })),
		undoMove: method(obj({ entry: int({ min: 1 }) })),
		moveUndone: method(obj({ entry: int({ min: 1 }) }), bool()),
	},
});

type ThreadData = { session: SessionId; title: string };
/** In the main chat, where a thread was started: its card. */
export const ThreadCardEntry = botsPlugin.entry<ThreadData>("thread-session");
/** In the main chat, a line from a thread. */
export const ThreadLineEntry = botsPlugin.entry<ThreadData & { line: string }>("thread-line");
/**
 * In the main chat, where `count` messages left its context for a thread, which was given `copied`. `drop`: all entries
 * that moved, also those a summary had replaced by then, which its edits don't reach.
 */
export const ThreadMovedEntry = botsPlugin.entry<ThreadData & { count: number; copied: number; drop: number[] }>(
	"thread-moved-out",
);
/** In the main chat, where those messages came back to its context. */
export const ThreadBackEntry = botsPlugin.entry<ThreadData & { drop: number[] }>("thread-moved-back");
/** In the main chat, where a topic was to move and could not. */
export const ThreadStayedEntry = botsPlugin.entry<{ title: string; why: string }>("thread-stayed");
/** A thread's first message: what was asked, and the background it came with. */
export const ThreadAskEntry = botsPlugin.entry<{ text: string; from: FromChat | null }>("thread-ask");
