// Which sessions are attached to which chat, on the server.
import {
	allow,
	arr,
	constant,
	deny,
	type FacetHost,
	type FacetSelf,
	method,
	obj,
	type PiRoamPrincipal,
	SessionId,
} from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { Attached, AttachedTo, AttachWork } from "./attached.ts";
import { botsPlugin } from "./plugin.ts";

/** The most kept over all chats, and shown for one: the newest. */
const KEPT_MAX = 1_000;
const SHOWN_MAX = 30;

const Row = obj({ chat: SessionId, attached: Attached });

const Stored = botsPlugin.document("attached", {
	version: 1,
	schema: obj({ rows: arr(Row) }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ rows: [] }),
});

/** Server only; it checks no caller. */
const AttachedStore = botsPlugin.local("attached-store", {
	version: 1,
	params: {},
	members: { rows: arr(Row), add: method(Row), forget: method(obj({ session: SessionId })) },
});

export function serveAttached(host: FacetHost<PiRoamPrincipal>, self: FacetSelf): void {
	host.serve(AttachedStore, (_params, self) => {
		const stored = self.document(Stored);
		return {
			rows: self.derive([stored], ([{ rows }]) => rows),
			add: async (row, ctx) => {
				await stored.change((draft) => {
					const others = draft.rows.filter(
						({ chat, attached: { session, conversation } }) =>
							chat !== row.chat ||
							session !== row.attached.session ||
							conversation !== row.attached.conversation,
					);
					draft.rows = [...others, row].slice(-KEPT_MAX);
				}, ctx);
				return null;
			},
			forget: async ({ session }, ctx) => {
				if (stored.value.rows.some(({ chat, attached }) => chat === session || attached.session === session))
					await stored.change((draft) => {
						draft.rows = draft.rows.filter(
							({ chat, attached }) => chat !== session && attached.session !== session,
						);
					}, ctx);
				return null;
			},
		};
	});
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(AttachedStore, {})).forget({ session }, ctx);
	});
	host.serve(
		AttachedTo,
		({ session }, _principal, _admitted, self) => ({
			attached: self.derive([self.get(AttachedStore, {}).rows], ([rows]) =>
				rows.flatMap(({ chat, attached }) => (chat === session ? [attached] : [])).slice(-SHOWN_MAX),
			),
		}),
		{ admit: admitOwner },
	);
	host.serve(
		AttachWork,
		({ session: chat }, _principal, _admitted, self) => {
			const store = self.get(AttachedStore, {});
			return {
				attach: async ({ session, conversation }, ctx) =>
					session === chat ? null : store.add({ chat, attached: { session, conversation, at: Date.now() } }, ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session
						? allow({})
						: deny("bots: the chat's own worker only"),
				),
		},
	);
}
