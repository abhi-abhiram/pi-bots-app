import { admin, editor, obj, plugin, viewer } from "@earendil-works/pi-roam/v1";

const rolesPlugin = plugin("abhi.bots-test-roles");
export const messages = rolesPlugin.messages({ en: { read: "Read", lock: "Lock", moderator: "Moderator" } });
export const Moderator = rolesPlugin.role("moderator", { label: messages.message("moderator") });
export const ForumKind = rolesPlugin.thing("forum", {
	version: 1,
	make: { atLeast: editor },
	ticks: {
		read: { label: messages.message("read"), atLeast: viewer },
		lock: { label: messages.message("lock"), atLeast: [admin, Moderator] },
	},
	input: obj({}),
});
