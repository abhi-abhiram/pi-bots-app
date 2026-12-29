// The bots on the server, for the Pi's owners: which there are, making one, and their memory.
import {
	arr,
	defineFacet,
	invalid,
	MyMarks,
	method,
	obj,
	type SessionId,
	sessionOf,
	str,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { admitOwner, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BOT_ID, Bots } from "./contract.ts";
import { forgetNote, makeFolder, readMemory, undoSave, writeNote } from "./folder.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";

/** As stored: a change here needs a new version of the document, so it stays apart from the contract's. */
const StoredBots = arr(obj({ id: str(), session: str<SessionId>() }));

const Stored = botsPlugin.document("bots", {
	version: 1,
	schema: obj({ bots: StoredBots }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ bots: [] }),
});

/** Each bot's session. Server only; it checks no caller. */
const BotStore = botsPlugin.local("bot-store", {
	version: 1,
	params: {},
	members: { bots: StoredBots, set: method(obj({ id: str(), session: str<SessionId>() })) },
});

/**
 * The coding app's own pin: a pinned session shows under Pinned and nowhere else in the sidebar, so a bot's chat is one
 * row there. The mark has no public name; were it gone, the chat would show in the tree instead.
 */
const PINNED = "pi.coding.pinned";

export default defineFacet((host) => {
	host.serve(BotStore, (_params, self) => {
		const stored = self.document(Stored);
		return {
			bots: self.derive([stored], ([{ bots }]) => bots),
			set: async (bot, ctx) => {
				await stored.change((draft) => {
					draft.bots = [...draft.bots.filter(({ id }) => id !== bot.id), bot];
				}, ctx);
				return null;
			},
		};
	});
	host.serve(
		Bots,
		(_params, _principal, _admitted, self) => {
			const store = self.get(BotStore, {});
			const things = self.get(Things, {});
			const device = self.get(OneThing, { kind: ThisDevice.name });
			const done = async (change: Promise<void>): Promise<null> => {
				await change;
				return null;
			};
			return {
				bots: store.bots,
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
				memory: ({ bot }) => readMemory(bot),
				write: ({ bot, note, was, text }) => done(writeNote(bot, note, was, text)),
				forget: ({ bot, note }) => done(forgetNote(bot, note)),
				undo: ({ bot, commit }) => done(undoSave(bot, commit)),
			};
		},
		{ admit: admitOwner },
	);
});
