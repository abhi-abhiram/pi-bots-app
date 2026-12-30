// Whether what is written in a composer asks a bot for something: it begins with the bot, then says what to do. A bot
// named anywhere else is only talked about, and the message goes to the chat as ever.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { SessionMention } from "@earendil-works/pi-roam/v1/sessions";
import { BotMention } from "./copies-contract.ts";

export type Named = { readonly id: string; readonly session: SessionId; readonly name: string };

/** What a composer holds: words, and chips. */
export type Written = readonly (string | { readonly type?: string; readonly subject?: unknown })[];

/** The bot asked, and what is written after its name; none where the message begins otherwise or says nothing more. */
export function askedOf<W extends Written>(
	written: W,
	bots: readonly Named[],
): { readonly bot: Named; readonly rest: readonly (W[number] | string)[] } | undefined {
	const first = written.findIndex((piece) => typeof piece !== "string" || piece.trim() !== "");
	const piece = written[first];
	if (piece === undefined) return undefined;
	const after = written.slice(first + 1);
	const found = typeof piece === "string" ? inWords(piece, bots) : inChip(piece, bots);
	if (found === undefined) return undefined;
	const rest = [found.words.replace(/^[\s,:]+/, ""), ...after].filter((each) => each !== "");
	const says = rest.some((each) => typeof each !== "string" || /[\p{L}\p{N}]/u.test(each));
	return says ? { bot: found.bot, rest } : undefined;
}

/** A bot's own chip, or the chip of its chat, which the list offers under the same name. */
function inChip(chip: Exclude<Written[number], string>, bots: readonly Named[]) {
	const subject = chip.subject as { readonly bot?: unknown; readonly session?: unknown } | undefined;
	const bot = bots.find(({ id, session }) =>
		chip.type === BotMention.name
			? subject?.bot === id
			: chip.type === SessionMention.name && subject?.session === session,
	);
	return bot === undefined ? undefined : { bot, words: "" };
}

/** `@Name` typed out, the longest name first, so that "Sam Two" is never "Sam". */
function inWords(text: string, bots: readonly Named[]) {
	const said = text.trimStart();
	if (!said.startsWith("@")) return undefined;
	const lower = said.slice(1).toLowerCase();
	const bot = bots
		.filter(({ name }) => name !== "" && lower.startsWith(name.toLowerCase()))
		.sort((a, b) => b.name.length - a.name.length)
		.find(({ name }) => !/^[\p{L}\p{N}_-]/u.test(lower.slice(name.length)));
	return bot === undefined ? undefined : { bot, words: said.slice(1 + bot.name.length) };
}
