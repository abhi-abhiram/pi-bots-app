// When each bot's chat starts afresh, on the server: the owners' settings, and the routine that asks the chats.
import {
	bool,
	contribute,
	type FacetHost,
	int,
	invalid,
	map,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	sleep,
	str,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { BotStore } from "./bot-store.ts";
import { memoryOf } from "./folder.ts";
import { FreshStarter, FreshStarts } from "./fresh-contract.ts";
import { DEFAULT_AT, DEFAULT_ZONE, dayDue, isTime, isZone, look, newRow } from "./fresh-times.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";

/** Mostly a look at the clock: a chat is asked only while its day is due. */
const CHECK_MS = 20_000;
/** The longest one chat may hold up the others: its worker may not start. */
const ASK_MS = 60_000;

const Tries = obj({ day: str(), count: int(), last: int() });
const Row = obj({ on: bool(), at: str(), timeZone: str(), day: str(), tries: Tries });

const Stored = botsPlugin.document("fresh-starts", {
	version: 1,
	schema: obj({ of: map(Row) }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ of: {} }),
});

/** The rows by session. Server only; it checks no caller. */
const FreshStore = botsPlugin.local("fresh-store", {
	version: 1,
	params: {},
	members: {
		rows: map(Row),
		set: method(obj({ session: SessionId, on: opt(bool()), at: opt(str()), timeZone: opt(str()), now: int() })),
		/** Keeps what a look at a chat found, beside what the owner may have set meanwhile. */
		keep: method(obj({ session: SessionId, day: str(), tries: Tries })),
	},
});

export function serveFreshStarts(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(FreshStore, (_params, self) => {
		const stored = self.document(Stored);
		return {
			rows: self.derive([stored], ([{ of }]) => of),
			set: async ({ session, on, at, timeZone, now }, ctx) => {
				await stored.change((draft) => {
					draft.of[session] ??= structuredClone(newRow(now)) as (typeof draft.of)[string];
					const row = draft.of[session];
					const wasOn = row.on;
					row.on = on ?? row.on;
					row.at = at ?? row.at;
					row.timeZone = timeZone ?? row.timeZone;
					if (!wasOn && row.on) row.day = dayDue(now, row.at, row.timeZone);
				}, ctx);
				return null;
			},
			keep: async ({ session, day, tries }, ctx) => {
				await stored.change((draft) => {
					const row = draft.of[session];
					if (row === undefined) return;
					if (day > row.day) row.day = day;
					row.tries = tries;
				}, ctx);
				return null;
			},
		};
	});
	host.serve(
		FreshStarts,
		(_params, _principal, _admitted, self) => {
			const store = self.get(FreshStore, {});
			const { bots } = self.get(BotStore, {});
			return {
				rules: self.derive([bots, store.rows], ([all, rows]) =>
					all.map(({ session }) => {
						const { on, at, timeZone } = rows[session] ?? { on: true, at: DEFAULT_AT, timeZone: DEFAULT_ZONE };
						return { session, on, at, timeZone };
					}),
				),
				set: async (change, ctx) => {
					if (!bots.value.some(({ session }) => session === change.session))
						throw invalid("args", "bots: that is no bot's chat", { message: messages.message("gone") });
					if (change.at !== undefined && !isTime(change.at))
						throw invalid("args", "bots: no such time", { message: messages.message("badTime") });
					if (change.timeZone !== undefined && !isZone(change.timeZone))
						throw invalid("args", "bots: no such time zone", { message: messages.message("badZone") });
					return store.set({ ...change, now: Date.now() }, ctx);
				},
			};
		},
		{ admit: admitOwner },
	);
	contribute(host, botsPlugin.id("mornings"), (self) => {
		const store = self.get(FreshStore, {});
		const { bots } = self.get(BotStore, {});
		const things = self.get(Things, {});
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			for (;;) {
				for (const { id, session } of bots.value)
					try {
						const now = Date.now();
						const row = store.rows.value[session];
						if (row === undefined) {
							await store.set({ session, now }, ctx);
							continue;
						}
						const found = await look(row, now, async (asked) => {
							const [chat] = await things.archivedOf({ workspaces: [session] }, ctx);
							// An archived chat is left alone; brought back, it is asked for the day then due.
							if (chat?.archived !== false) return "busy";
							return runtime.value.host.root(
								async (root) =>
									(
										await (
											await root.get(FreshStarter, { session })
										).ask({ ...asked, memory: memoryOf(id), now }, root)
									).answer,
								withAbortSignal(AbortSignal.timeout(ASK_MS), ctx),
							);
						});
						if (found !== undefined) await store.keep({ session, ...found }, ctx);
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						reportError(`bots: ${id}'s chat was not started afresh`, error, ctx);
					}
				await sleep(CHECK_MS, ctx);
			}
		});
	});
}
