// A bot's chat starts afresh each morning: what the page, the server and the chat's worker share.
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
} from "@earendil-works/pi-roam/v1";
import { botsPlugin } from "./plugin.ts";

const Day = str({ pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" });

export const FreshRule = obj({ session: SessionId, on: bool(), at: str(), timeZone: str() });
export type FreshRule = Static<typeof FreshRule>;

/** When each bot's chat starts afresh, for the Pi's owners. */
export const FreshStarts = botsPlugin.remote("fresh-starts", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { rules: arr(FreshRule) },
	methods: {
		/** Changes what is given; `at` as `07:30`. Switched on, it begins at the next `at`. */
		set: method(
			obj({
				session: SessionId,
				on: opt(bool()),
				at: opt(str({ max: 5 })),
				timeZone: opt(str({ min: 1, max: 64 })),
			}),
		),
	},
});

/** Starts a bot's main chat afresh, on its worker. For the server alone, which knows the bots and the time. */
export const FreshStarter = botsPlugin.remote("fresh-starter", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** See `Ask`; `memory` is the bot's memory folder, `now` the server's time. */
		ask: method(
			obj({ day: Day, attempt: union([int({ min: 1 }), nul()]), memory: str(), now: int() }),
			obj({ answer: oneOf("done", "nothing", "busy", "started", "ended") }),
		),
	},
});

/** What the plugin asks the bot to save before day `day`: an input of its own kind. */
export type SaveData = { day: string; memory: string };
export const SaveEntry = botsPlugin.entry<SaveData>("save-day");
/** Begins the bot's context anew: the model sees this entry's text and what follows it. */
export const DayEntry = botsPlugin.entry<{ day: string }>("new-day");
