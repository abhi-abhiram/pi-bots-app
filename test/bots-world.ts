// A test Pi with the plugin and bots in it: `Me`, the person's place, with the project `Sync`, and bots with a project.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { type SessionId, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { Bots } from "../contract.ts";
import { makeFolder } from "../folder.ts";
import { BotStore } from "../server.ts";
import { BotThreads, ChatSide } from "../sessions-contract.ts";
import { ThreadStore } from "../sessions-server.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";
import { testWorld } from "./world.ts";

export async function botsWorld(plugins: readonly string[] = []) {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const w = await testWorld([copy, ...plugins]);
	const me = await w.project(w.pi, "Me");
	const sync = await w.project(me, "Sync");
	/** A bot with a project; its chat and its threads each have a model that answers `script`. */
	const bot = async (name: string, script: readonly string[]) => {
		const id = `${name.toLowerCase().replace(/ /g, "-")}-${uuidv7().slice(-6)}`;
		await makeFolder(id, name);
		const session = await w.session(w.pi, name, script, false);
		await w.asServer(async (ctx) => (await ctx.get(BotStore, {})).set({ id, session }, ctx));
		const moved = await w.as(w.by, async (ctx) =>
			(await ctx.get(Bots, {})).toProject({ session, accepts: null }, ctx),
		);
		assert.ok(moved.kind === "moved", JSON.stringify(moved));
		return { id, session, project: moved.project };
	};
	const start = (session: SessionId, text: string, request: string = uuidv7()) =>
		w.as(w.by, async (ctx) => (await ctx.get(BotThreads, {})).start({ session, text, request }, ctx));
	const resume = (request: string) =>
		w.as(w.by, async (ctx) => (await ctx.get(BotThreads, {})).resume({ request }, ctx));
	const stored = () => w.asServer(async (ctx) => (await ctx.get(ThreadStore, {})).threads.value);
	const entriesOf = async (session: SessionId, kind: { readonly kind: string }): Promise<EntryRecord[]> =>
		(await w.entries(session)).filter((entry) => entry.kind === kind.kind);
	const names = async (place: WorkspaceId) => (await w.children(place)).map(({ name }) => name);
	/** What the chat's next thread would get as background. */
	const contextOf = (session: SessionId) =>
		w.asServer(async (ctx) =>
			JSON.stringify((await (await ctx.get(ChatSide, { session })).begin({ text: "-" }, ctx)).from),
		);
	return {
		w,
		me,
		sync,
		bot,
		start,
		resume,
		stored,
		entriesOf,
		names,
		contextOf,
		close: async () => {
			await w.close();
			await rm(copy, { recursive: true, force: true });
			await rm(repository, { recursive: true, force: true });
		},
	};
}
export type BotsWorld = Awaited<ReturnType<typeof botsWorld>>;

export const pause = (ms: number): Promise<void> => new Promise((settled) => setTimeout(settled, ms));
