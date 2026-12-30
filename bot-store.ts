// Which bots there are and what each owner looked at, for the plugin's server code alone; it checks no caller.
import { arr, int, method, obj, PersonId, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { botsPlugin } from "./plugin.ts";

/** As stored: a change here needs a new version of the document, so it stays apart from the contract's. */
export const StoredBots = arr(obj({ id: str(), session: str<SessionId>() }));

export const SeenRow = obj({
	person: PersonId,
	session: SessionId,
	conversation: ConversationKey,
	at: int({ min: 0 }),
});

export const BotStore = botsPlugin.local("bot-store", {
	version: 1,
	params: {},
	members: {
		bots: StoredBots,
		seen: arr(SeenRow),
		set: method(obj({ id: str(), session: str<SessionId>() })),
		see: method(SeenRow),
	},
});
