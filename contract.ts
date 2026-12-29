// The bots: folders of the bots' repository, each with a project its chats are in. Owners only, as a bot's memory is
// about its person.
import { arr, bool, method, obj, Server, type Static, str, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { botsPlugin } from "./plugin.ts";

/** A bot's panel over whatever page shows: its setup and its memory. */
export const BotPanelRoute = botsPlugin.modalRoute("bot");

/** A bot's id: its folder's name. */
export const BOT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BotId = str({ pattern: BOT_ID.source });
/** A note's path in the memory folder. */
const NoteName = str({ pattern: "^(archive/)?[A-Za-z0-9][A-Za-z0-9_-]*\\.md$", max: 120 });
const Project = str<WorkspaceId>({ min: 1, max: 100 });

/** `folder`: its memory, where its chats work. */
export const Bot = obj({ id: BotId, name: str(), about: str(), folder: str() });
export type Bot = Static<typeof Bot>;

/** The project each bot that is set up has its chats in. */
export const Projects = arr(obj({ bot: BotId, project: Project }));

/** `text` is the whole file; `about` is its line in the index. */
export const Note = obj({ name: str(), about: str(), text: str(), archived: bool() });
export type Note = Static<typeof Note>;

export const Save = obj({ commit: str(), at: str(), what: str() });
export type Save = Static<typeof Save>;

/** `index` is in every chat of the bot; the notes are opened when needed. */
export const Memory = obj({ index: str(), notes: arr(Note), saves: arr(Save) });
export type Memory = Static<typeof Memory>;

/** The index's own name, for `write`. */
export const INDEX = "AGENTS.md";

export const Bots = botsPlugin.remote("bots", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { projects: Projects },
	methods: {
		list: method(obj({}), arr(Bot)),
		setProject: method(obj({ bot: BotId, project: Project })),
		memory: method(obj({ bot: BotId }), Memory),
		/** Replaces the text of the index or a note; refused when it is no longer `was`: the bot changed it meanwhile. */
		write: method(obj({ bot: BotId, note: NoteName, was: str({ max: 100_000 }), text: str({ max: 100_000 }) })),
		/** Deletes a note and its line in the index. */
		forget: method(obj({ bot: BotId, note: NoteName })),
		undo: method(obj({ bot: BotId, commit: str({ pattern: "^[0-9a-f]{40}$" }) })),
	},
});

/** A project's chats, the newest first. */
export const Chats = botsPlugin.selection("chats", {
	kinds: [SessionWorkspace],
	depth: "here",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
