// The bots as the page reads them, live.
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Held, type Hold, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type Bot, Bots, type Seen } from "./contract.ts";

const READ = ["bots"] as const;
const HOMES = ["homes"] as const;
const SEEN = ["seen"] as const;
export type BotsHeld = Held<typeof Bots, typeof READ>;

export const useBots = (): Hold<typeof Bots, typeof READ> => useHeld(Bots, {}, READ);

/** When this person last looked at each thread; `undefined` while it loads. */
export function useSeen(): readonly Seen[] | undefined {
	const hold = useHeld(Bots, {}, SEEN);
	return hold.kind === "ready" ? hold.held.data.seen : undefined;
}

/** The project of bot `bot`: `null` for one that has none yet, `undefined` while that loads. */
export function useHome(bot: string | undefined): WorkspaceId | null | undefined {
	const hold = useHeld(Bots, {}, HOMES);
	const homes = hold.kind === "ready" ? hold.held.data.homes : undefined;
	if (homes === undefined || bot === undefined) return undefined;
	return homes.find((home) => home.bot === bot)?.project ?? null;
}

/** The bot whose chat `session` is; none for another session, and for a reader who isn't an owner. */
export function useBotOf(session: SessionId | undefined): { readonly bot: Bot; readonly held: BotsHeld } | undefined {
	const hold = useBots();
	if (hold.kind !== "ready") return undefined;
	const bot = hold.held.data.bots.find((each) => each.session === session);
	return bot === undefined ? undefined : { bot, held: hold.held };
}
