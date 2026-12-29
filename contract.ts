// The bots: each a folder of the bots' repository and one session, its chat, which goes on for good. Owners only, as a
// bot's memory is about its person. A chat is cut into topics, which its session's worker writes and lists.
import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { botsPlugin } from "./plugin.ts";

/** The dialog that names a new bot. */
export const NewBotRoute = botsPlugin.modalRoute("new");

/** A bot's id: its folder's name. */
export const BOT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BotId = str({ pattern: BOT_ID.source });
/** A note's path in the memory folder. */
const NoteName = str({ pattern: "^(archive/)?[A-Za-z0-9][A-Za-z0-9_-]*\\.md$", max: 120 });

/** A bot's name is its session's. */
export const Bot = obj({ id: BotId, session: SessionId });
export type Bot = Static<typeof Bot>;

/** `text` is the whole file; `about` is its line in the index. */
export const Note = obj({ name: str(), about: str(), text: str(), archived: bool() });
export type Note = Static<typeof Note>;

export const Save = obj({ commit: str(), at: str(), what: str() });
export type Save = Static<typeof Save>;

/** `index` is always in the bot's prompt; the notes are opened when needed. */
export const Memory = obj({ index: str(), notes: arr(Note), saves: arr(Save) });
export type Memory = Static<typeof Memory>;

/** The index's own name, for `write`. */
export const INDEX = "AGENTS.md";

export const Bots = botsPlugin.remote("bots", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { bots: arr(Bot) },
	methods: {
		/** Makes a bot, its chat below `place`. A folder of that name with no live chat is taken, with its memory. */
		make: method(
			obj({
				name: str({ min: 1, max: 40 }),
				place: str<WorkspaceId>({ min: 1, max: 100 }),
				model: union([ModelChoice, nul()]),
			}),
			obj({ session: SessionId }),
		),
		memory: method(obj({ bot: BotId }), Memory),
		/** Replaces the text of the index or a note; refused when it is no longer `was`: the bot changed it meanwhile. */
		write: method(obj({ bot: BotId, note: NoteName, was: str({ max: 100_000 }), text: str({ max: 100_000 }) })),
		/** Deletes a note and its line in the index. */
		forget: method(obj({ bot: BotId, note: NoteName })),
		undo: method(obj({ bot: BotId, commit: str({ pattern: "^[0-9a-f]{40}$" }) })),
	},
});

/** A topic as it is listed: `id` the entry that began it, `entry` the message to show, `at` when it began. */
export const Topic = obj({ id: int(), title: str(), line: str(), entry: int(), at: int(), current: bool() });
export type Topic = Static<typeof Topic>;

/** The topics of a session's main conversation, on its worker. */
export const Topics = botsPlugin.remote("topics", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** The topics something was said in, the newest first; with a query, those it occurs in, at its first place. */
		list: method(obj({ query: str({ max: 200 }) }), arr(Topic)),
		/** Begins a topic: the bot no longer sees what is above. Nothing where the current one is still empty. */
		fresh: method(),
		/** Takes the newest topic back while nothing was said in it: the bot reads the one before it again. */
		back: method(),
		/** Begins a topic with what was said in an earlier one. */
		again: method(obj({ topic: int() })),
	},
	ticks: { read: { gives: ["list"] }, send: { gives: ["fresh", "back", "again"] } },
});

/** Begins a topic; `from` is the title of the earlier one it goes on with. */
export const TopicEntry = botsPlugin.entry<{ from: string | null }>("topic");
/** Takes topic `topic`, still empty, back: the one before it goes on. */
export const TakenBackEntry = botsPlugin.entry<{ topic: number }>("taken-back");
