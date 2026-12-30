// The sessions an agent opened or gave work to, by the chat it did that from: what the page, the server and the chats'
// workers share. A bot's copies are not among them (`copies-contract.ts`).
import { arr, int, method, obj, Server, SessionId, type Static, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { botsPlugin } from "./plugin.ts";

/** `session` was opened or given work in `conversation` of the chat, last at `at`. */
export const Attached = obj({ session: SessionId, conversation: ConversationKey, at: int({ min: 0 }) });
export type Attached = Static<typeof Attached>;

/** The sessions attached to chat `session`, for the Pi's owners, who see of each what they may see of it anyway. */
export const AttachedTo = botsPlugin.remote("attached-to", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { attached: arr(Attached) },
});

/** What a chat's own worker tells the server. */
export const AttachWork = botsPlugin.remote("attach-work", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { attach: method(obj({ session: SessionId, conversation: ConversationKey })) },
});

/** The time in an id Pi Roam makes, a version 7 UUID, in milliseconds; 0 for any other. */
export function timeOf(id: string | WorkspaceId): number {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(id) ? Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16) : 0;
}
