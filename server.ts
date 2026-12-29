// The bots on the server, for the Pi's owners: which there are, making one, their threads and their memory.
import type { EntryId } from "@earendil-works/pi-durable";
import {
	allow,
	arr,
	type Context,
	constant,
	defineFacet,
	deny,
	forbidden,
	int,
	invalid,
	MyMarks,
	method,
	obj,
	PersonId,
	SessionId,
	sessionOf,
	str,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	admitOwner,
	callerKey,
	OneThing,
	ServerRuntime,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BOT_ID, Bots } from "./contract.ts";
import { forgetNote, makeFolder, readMemory, undoSave, writeNote } from "./folder.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { BotChat, oneLine, ThreadStarter } from "./threads-contract.ts";

/** As stored: a change here needs a new version of the document, so it stays apart from the contract's. */
const StoredBots = arr(obj({ id: str(), session: str<SessionId>() }));

const Stored = botsPlugin.document("bots", {
	version: 1,
	schema: obj({ bots: StoredBots }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ bots: [] }),
});

const SeenRow = obj({ person: PersonId, session: SessionId, conversation: ConversationKey, at: int({ min: 0 }) });
/** The most threads kept as seen, over all bots and owners: the newest. */
const SEEN_MAX = 500;

const StoredSeen = botsPlugin.document("threads-seen", {
	version: 1,
	schema: obj({ seen: arr(SeenRow) }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ seen: [] }),
});

/** Each bot's session. Server only; it checks no caller. */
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

/**
 * The coding app's own pin: a pinned session shows under Pinned and nowhere else in the sidebar, so a bot's chat is one
 * row there. The mark has no public name; were it gone, the chat would show in the tree instead.
 */
const PINNED = "pi.coding.pinned";

export default defineFacet((host) => {
	host.serve(BotStore, (_params, self) => {
		const stored = self.document(Stored);
		const seen = self.document(StoredSeen);
		return {
			bots: self.derive([stored], ([{ bots }]) => bots),
			seen: self.derive([seen], ([value]) => value.seen),
			set: async (bot, ctx) => {
				await stored.change((draft) => {
					draft.bots = [...draft.bots.filter(({ id }) => id !== bot.id), bot];
				}, ctx);
				return null;
			},
			see: async (row, ctx) => {
				await seen.change((draft) => {
					const known = draft.seen.find(
						(each) =>
							each.person === row.person &&
							each.session === row.session &&
							each.conversation === row.conversation,
					);
					if (known !== undefined) known.at = Math.max(known.at, row.at);
					else draft.seen = [...draft.seen, row].slice(-SEEN_MAX);
				}, ctx);
				return null;
			},
		};
	});
	host.serve(
		BotChat,
		({ session }, _principal, _admitted, self) => ({
			bot: self.derive([self.get(BotStore, {}).bots], ([bots]) => bots.some((bot) => bot.session === session)),
		}),
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session ? allow({}) : deny("bots: its worker only"),
				),
		},
	);
	host.serve(
		Bots,
		(_params, principal, _admitted, self) => {
			const store = self.get(BotStore, {});
			const runtime = self.registry(ServerRuntime);
			/** The person asking, who holds `ticks` on the agents of `session`, a bot's chat; refused otherwise. */
			const asker = async (session: SessionId, ticks: readonly string[], ctx: Context) => {
				if (principal.kind !== "person" || !store.bots.value.some((bot) => bot.session === session))
					throw forbidden("bots: that is no bot's chat");
				const access = await runtime.value.host.root(
					async (root) =>
						(await root.get(SessionAccess, { session, callerKey: callerKey(principal) })).answer.value,
					ctx,
				);
				if (!ticks.every((tick) => access?.ticks.includes(tick)))
					throw forbidden("bots: not yours to do in this chat");
				return principal;
			};
			const things = self.get(Things, {});
			const device = self.get(OneThing, { kind: ThisDevice.name });
			const done = async (change: Promise<void>): Promise<null> => {
				await change;
				return null;
			};
			return {
				bots: store.bots,
				seen: self.derive([store.seen], ([rows]) =>
					rows.flatMap(({ person, ...row }) =>
						principal.kind === "person" && person === principal.person ? [row] : [],
					),
				),
				make: async ({ name: typed, place, model }, ctx) => {
					const name = typed.trim();
					const id = name
						.toLowerCase()
						.replace(/[^a-z0-9]+/g, "-")
						.replace(/^-|-$/g, "");
					if (!BOT_ID.test(id)) throw invalid("args", "bots: no id", { message: messages.message("badName") });
					const known = store.bots.value.find((bot) => bot.id === id);
					if (known !== undefined) {
						const [found] = await things.archivedOf({ workspaces: [known.session] }, ctx);
						if (found?.archived === false)
							throw invalid("args", `bots: ${id} is there`, { message: messages.message("taken", name) });
					}
					// As the caller, so their own rights in the place decide.
					const maker = withTicks(await ctx.get(Workspace, { workspace: place }), "make");
					if (maker === undefined || device.thing.value === "")
						throw invalid("args", "bots: no place", { message: messages.message("nowhere") });
					const folder = await makeFolder(id, name);
					// This device's one thing is a machine.
					const location = { machine: device.thing.value as MachineId, folder };
					const { workspace } = await maker.makeWorkspace(
						{
							kind: SessionWorkspace.name,
							name,
							input: { model, shared: false, location: { kind: "folder", location } },
						},
						ctx,
					);
					const session = sessionOf(workspace);
					await store.set({ id, session }, ctx);
					const marks = await ctx.get(MyMarks, {});
					await marks.set({ workspace, row: workspace, mark: PINNED, value: true }, ctx);
					return { session };
				},
				startThread: async ({ session, text, request }, ctx) => {
					// Adding an agent is a change of the session's agents: Configure, beside Send for the message.
					const { person, name } = await asker(session, ["send", "configure"], ctx);
					return runtime.value.host.root(
						async (root) =>
							(await root.get(ThreadStarter, { session })).start({ text, request, person, name }, root),
						ctx,
					);
				},
				threadResult: async ({ session, conversation }, ctx) => {
					await asker(session, ["read"], ctx);
					const { answers } = await runtime.value.host.root(
						async (root) =>
							(await root.get(SessionControl, { session })).answer({ conversation, entries: 20 }, root),
						ctx,
					);
					return oneLine(answers.at(-1)?.text ?? "", 200);
				},
				undoMove: async ({ session, conversation, entry }, ctx) => {
					await asker(session, ["send", "configure"], ctx);
					await runtime.value.host.root(
						async (root) =>
							(await root.get(ThreadStarter, { session })).undoMove(
								{ conversation, entry: entry as EntryId },
								root,
							),
						ctx,
					);
					return null;
				},
				moveUndone: async ({ session, conversation }, ctx) => {
					await asker(session, ["read"], ctx);
					return runtime.value.host.root(
						async (root) => (await root.get(ThreadStarter, { session })).undone({ conversation }, root),
						ctx,
					);
				},
				see: async (row, ctx) => {
					const { person } = await asker(row.session, ["read"], ctx);
					return store.see({ person, ...row }, ctx);
				},
				memory: ({ bot }) => readMemory(bot),
				write: ({ bot, note, was, text }) => done(writeNote(bot, note, was, text)),
				forget: ({ bot, note }) => done(forgetNote(bot, note)),
				undo: ({ bot, commit }) => done(undoSave(bot, commit)),
			};
		},
		{ admit: admitOwner },
	);
});
