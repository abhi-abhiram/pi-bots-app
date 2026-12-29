import { method, obj, plugin, Session, SessionId } from "@earendil-works/pi-roam/v1";

export const OldChat = plugin("abhi.bots-old-chat").remote("old-chat", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { cut: method() },
});
