// The app's piece of the address: none is a new chat with the first bot, `~new/<bot>` with that one, `~chat/<session>` a
// chat, `~memory/<bot>` what a bot remembers.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export type BotsRoute =
	| { readonly kind: "home" }
	| { readonly kind: "new"; readonly bot: string }
	| { readonly kind: "chat"; readonly session: SessionId }
	| { readonly kind: "memory"; readonly bot: string };

export const botsRoute: RouteShape<BotsRoute> = {
	parse: ([kind, id, ...more]) => {
		if (kind === undefined) return { value: { kind: "home" }, inner: [] };
		if (id === undefined || more.length > 0 || !/^[a-z0-9-]+$/.test(id)) return undefined;
		if (kind === "~new") return { value: { kind: "new", bot: id }, inner: [] };
		if (kind === "~chat") return { value: { kind: "chat", session: id as SessionId }, inner: [] };
		if (kind === "~memory") return { value: { kind: "memory", bot: id }, inner: [] };
		return undefined;
	},
	format: (value) => {
		if (value.kind === "home") return [];
		return [`~${value.kind}`, value.kind === "chat" ? value.session : value.bot];
	},
};
