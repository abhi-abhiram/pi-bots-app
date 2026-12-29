// What the sidebar and a bot's panel read: the bots, and the projects their chats are in.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Held, type RouteShape, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { type Bot, Bots } from "./contract.ts";

const READ = ["projects"] as const;
export type BotsHeld = Held<typeof Bots, typeof READ>;

export type BotsAnswer =
	| { readonly kind: "loading" }
	| { readonly kind: "unavailable" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "ready"; readonly held: BotsHeld; readonly bots: readonly Bot[] };

/** The bots in the folder, read once a visit, and their projects, live. */
export function useBots(): BotsAnswer {
	const hold = useHeld(Bots, {}, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const plain = held?.plain;
	const { run, error } = useAction(held);
	const [bots, setBots] = useState<readonly Bot[]>();
	useEffect(() => {
		if (plain !== undefined) void run(async (ctx) => setBots(await plain.list({}, ctx)));
	}, [plain, run]);
	if (hold.kind === "unavailable") return { kind: "unavailable" };
	if (hold.kind === "failed") return { kind: "failed", error: hold.error };
	if (held !== undefined && bots !== undefined) return { kind: "ready", held, bots };
	return error === undefined ? { kind: "loading" } : { kind: "failed", error };
}

export const projectOf = (held: BotsHeld, bot: string): WorkspaceId | undefined =>
	held.data.projects.find((each) => each.bot === bot)?.project;

/** The panel's piece of the address: the bot's id, or none for the first bot. */
export const botRoute: RouteShape<string | undefined> = {
	parse: ([bot, ...more]) =>
		more.length > 0 || (bot !== undefined && !/^[a-z0-9-]+$/.test(bot)) ? undefined : { value: bot, inner: [] },
	format: (bot) => (bot === undefined ? [] : [bot]),
};
