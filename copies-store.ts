// The copies there are and how far each is, for the plugin's server code alone; it checks no caller.
import {
	arr,
	type FacetHost,
	int,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AT_ONCE, CopyState } from "./copies-contract.ts";
import { botsPlugin } from "./plugin.ts";

/** What a copy is asked: by whom, and in which chat. */
const ASKED = {
	id: str(),
	/** The bot's folder, and its name then. */
	bot: str(),
	name: str(),
	title: str(),
	task: str(),
	chat: SessionId,
	conversation: ConversationKey,
	person: PersonId,
	personName: str(),
};

const CopyRow = obj({
	...ASKED,
	state: CopyState,
	session: union([SessionId, nul()]),
	/** The time of its newest answer the person was told of. */
	seen: int(),
	result: str(),
	remember: str(),
	/** How many results it handed in, and how many of them are in the chat. */
	handed: int(),
	delivered: int(),
});
export type CopyRow = Static<typeof CopyRow>;

/** Copies kept once they ended: the newest. Their cards need nothing more. */
const ENDED_MAX = 100;

/** One that failed without a session was never started. */
const isOver = ({ state, session, handed, delivered }: CopyRow): boolean =>
	(state === "done" || state === "closed" || (state === "failed" && session === null)) && handed === delivered;
/** Whether the routine has something to do for it. */
export const isLive = (row: CopyRow): boolean => !isOver(row);

const Stored = botsPlugin.document("copies", {
	version: 1,
	schema: obj({ copies: arr(CopyRow), atOnce: int() }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ copies: [], atOnce: AT_ONCE }),
});

export const CopyStore = botsPlugin.local("copy-store", {
	version: 1,
	params: {},
	members: {
		copies: arr(CopyRow),
		atOnce: int(),
		/** One that is there already stays as it is. */
		add: method(obj(ASKED)),
		change: method(
			obj({
				id: str(),
				state: opt(CopyState),
				session: opt(SessionId),
				seen: opt(int()),
				delivered: opt(int()),
			}),
		),
		finish: method(obj({ session: SessionId, result: str(), remember: str() })),
		setAtOnce: method(obj({ atOnce: int() })),
	},
});

export function serveCopyStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CopyStore, (_params, self) => {
		const stored = self.document(Stored);
		return {
			copies: self.derive([stored], ([{ copies }]) => copies),
			atOnce: self.derive([stored], ([{ atOnce }]) => atOnce),
			add: async (asked, ctx) => {
				await stored.change((draft) => {
					if (draft.copies.some(({ id }) => id === asked.id)) return;
					const over = draft.copies.filter(isOver);
					const dropped = new Set(over.slice(0, Math.max(0, over.length - ENDED_MAX)).map(({ id }) => id));
					draft.copies = [
						...draft.copies.filter(({ id }) => !dropped.has(id)),
						{
							...asked,
							state: "waiting",
							session: null,
							seen: 0,
							result: "",
							remember: "",
							handed: 0,
							delivered: 0,
						},
					];
				}, ctx);
				return null;
			},
			change: async ({ id, state, session, seen, delivered }, ctx) => {
				await stored.change((draft) => {
					const row = draft.copies.find((each) => each.id === id);
					if (row === undefined) return;
					if (state !== undefined) row.state = state;
					if (session !== undefined) row.session = session;
					if (seen !== undefined) row.seen = seen;
					if (delivered === undefined) return;
					row.delivered = delivered;
					if (row.handed === delivered) {
						row.result = "";
						row.remember = "";
					}
				}, ctx);
				return null;
			},
			finish: async ({ session, result, remember }, ctx) => {
				await stored.change((draft) => {
					const row = draft.copies.find((each) => each.session === session);
					if (row === undefined) return;
					row.result = result;
					row.remember = remember;
					row.handed += 1;
				}, ctx);
				return null;
			},
			setAtOnce: async ({ atOnce }, ctx) => {
				await stored.change((draft) => {
					draft.atOnce = atOnce;
				}, ctx);
				return null;
			},
		};
	});
}
