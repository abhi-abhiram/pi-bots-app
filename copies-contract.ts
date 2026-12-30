// Copies of a bot: each a session of its own that does one task, puts its result in the chat it was asked in, and
// closes. What the page, the server and the sessions' workers share.
import {
	arr,
	bool,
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
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { botsPlugin } from "./plugin.ts";
import { RequestKey, ThreadText } from "./threads-contract.ts";

/** How many copies work at once until an owner sets another number, and the most they may set. */
export const AT_ONCE = 2;
export const AT_ONCE_MAX = 10;

/** The most a copy hands in, and the most it has the bot remember. */
export const RESULT_MAX = 20_000;
export const REMEMBER_MAX = 2_000;

/**
 * `waiting`: for its turn. `asks`: its run ended without a result, so it waits for the person. `closed`: archived by a
 * person, or its bot went, before there was a result.
 */
export const CopyState = oneOf("waiting", "starting", "working", "asks", "failed", "stopped", "done", "closed");
export type CopyState = Static<typeof CopyState>;

/** `name` is the bot's when it was asked; `conversation` of `chat` is where. */
export const Copy = obj({
	id: RequestKey,
	name: str(),
	title: str(),
	state: CopyState,
	session: union([SessionId, nul()]),
	chat: SessionId,
	conversation: ConversationKey,
});
export type Copy = Static<typeof Copy>;

/** The copies, for the Pi's owners. */
export const Copies = botsPlugin.remote("copies", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { copies: arr(Copy), atOnce: int() },
	methods: {
		/** Asked in `conversation` of `chat`, where its result goes. `id` is one start, however often asked. */
		start: method(
			obj({
				id: RequestKey,
				bot: str({ min: 1, max: 40 }),
				task: ThreadText,
				chat: SessionId,
				conversation: ConversationKey,
			}),
		),
		/** What a done copy handed in; empty for one from before results were kept. */
		result: method(obj({ id: RequestKey }), str()),
		setAtOnce: method(obj({ atOnce: int({ min: 1, max: AT_ONCE_MAX }) })),
	},
});

/** What a copy's own worker asks of the server. */
export const CopyWork = botsPlugin.remote("copy-work", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	/** Whether the session is a copy. */
	state: { copy: bool() },
	methods: {
		/** Hands in the result; the session closes once its run ended. */
		finish: method(
			obj({ result: str({ min: 1, max: RESULT_MAX }), remember: opt(str({ min: 1, max: REMEMBER_MAX })) }),
		),
	},
});

/** A chat or a copy on its worker, for the server alone. */
export const CopySide = botsPlugin.remote("copy-side", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** Answers once this copy has its tool and its rules. */
		ready: method(obj({})),
		/** Writes an entry the agent reads with its next message, starting no run; once for each `request`. */
		write: method(
			obj({
				request: str({ min: 1, max: 200 }),
				conversation: opt(ConversationKey),
				kind: str(),
				data: unknown(),
				text: str(),
			}),
		),
	},
});

/** In the chat, where a copy was asked for: the chat's agent reads it, the person sees the copy in the list. */
export const CopyEntry = botsPlugin.entry<{ id: string; name: string; title: string; task: string }>("copy");
/** In the chat, a copy's result. */
export const CopyResultEntry = botsPlugin.entry<{ id: string; name: string; title: string; result: string }>(
	"copy-result",
);
/** In the bot's own chat, what a copy has it remember. */
export const CopyNoteEntry = botsPlugin.entry<{ title: string; note: string }>("copy-note");

/** A bot named with `@`. */
export const BotMention = defineMentionType(botsPlugin.id("bot"), obj({ bot: str({ min: 1, max: 40 }) }));
