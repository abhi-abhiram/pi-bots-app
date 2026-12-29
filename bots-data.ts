// What the sidebar and a bot's panel read: the bots, and the projects their chats are in.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Held, type RouteShape, useAction, useHeld, useTargetNames } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { type Bot, Bots } from "./contract.ts";

const READ = ["projects"] as const;
export type BotsHeld = Held<typeof Bots, typeof READ>;

export type BotsAnswer =
	| { readonly kind: "loading" }
	| { readonly kind: "unavailable" }
	| { readonly kind: "failed"; readonly error: string }
	| {
			readonly kind: "ready";
			readonly held: BotsHeld;
			readonly bots: readonly Bot[];
			readonly projects: BotProjects;
	  };

/** The project of each bot that is set up. */
export type BotProjects = ReadonlyMap<string, WorkspaceId>;

const NONE: BotsHeld["data"]["projects"] = [];

/** The bots in the folder, read once a visit, and their projects, live. */
export function useBots(): BotsAnswer {
	const hold = useHeld(Bots, {}, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const plain = held?.plain;
	const { run, error } = useAction(held);
	const stored = held?.data.projects ?? NONE;
	const names = useTargetNames({ workspaces: stored.map(({ project }) => project) });
	const [bots, setBots] = useState<readonly Bot[]>();
	useEffect(() => {
		if (plain !== undefined) void run(async (ctx) => setBots(await plain.list({}, ctx)));
	}, [plain, run]);
	if (hold.kind === "unavailable") return { kind: "unavailable" };
	if (hold.kind === "failed") return { kind: "failed", error: hold.error };
	if (held !== undefined && bots !== undefined) {
		// One archived or deleted since is no project: its bot is set up again. While names load, all count as there.
		const live = stored.filter(({ project }) => names.loading || names.workspaces.has(project));
		return { kind: "ready", held, bots, projects: new Map(live.map(({ bot, project }) => [bot, project])) };
	}
	return error === undefined ? { kind: "loading" } : { kind: "failed", error };
}

/** The panel's piece of the address: the bot's id. */
export const botRoute: RouteShape<string> = {
	parse: ([bot, ...more]) => (bot === undefined || more.length > 0 ? undefined : { value: bot, inner: [] }),
	format: (bot) => [bot],
};
