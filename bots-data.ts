// The bots as the page reads them, live.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { type Held, type Hold, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type Bot, Bots } from "./contract.ts";

const READ = ["bots", "seen"] as const;
export type BotsHeld = Held<typeof Bots, typeof READ>;

export const useBots = (): Hold<typeof Bots, typeof READ> => useHeld(Bots, {}, READ);

/** The bot whose chat `session` is; none for another session, and for a reader who isn't an owner. */
export function useBotOf(session: SessionId | undefined): { readonly bot: Bot; readonly held: BotsHeld } | undefined {
	const hold = useBots();
	if (hold.kind !== "ready") return undefined;
	const bot = hold.held.data.bots.find((each) => each.session === session);
	return bot === undefined ? undefined : { bot, held: hold.held };
}
