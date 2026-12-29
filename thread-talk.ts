// What the person and the bot said in the main chat, as a thread is given it: a few last messages as background.
import { INPUT_ENTRY, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { ContextView, EntryId, EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { startOf } from "./threads-contract.ts";

/** One message of the person or the bot; its text word for word. */
export type Said = {
	readonly entry: EntryId;
	readonly who: "person" | "bot";
	readonly at: number;
	readonly text: string;
};

const LAST = 6;
const LAST_EACH_MAX = 1_500;
const callsOf = (entry: EntryRecord): readonly string[] => {
	const message = entry.model?.[0];
	return message?.role === "assistant"
		? message.content.flatMap((part) => (part.type === "toolCall" ? [part.id] : []))
		: [];
};

/** What a person or the bot said in `entry`; nothing for anything else, such as a tool's result or another agent's words. */
export function saidIn(entry: EntryRecord): Said | undefined {
	const message = entry.model?.[0];
	const person = message?.role === "user" && entry.kind === INPUT_ENTRY && inputAuthor(entry)?.kind === "person";
	const bot = message?.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted";
	if (message === undefined || !(person || bot)) return undefined;
	type Part = { readonly type: string; readonly text?: string };
	const { content } = message;
	const parts: readonly Part[] =
		typeof content === "string"
			? [{ type: "text", text: content }]
			: person
				? saidParts<Part>(content, entry)
				: content;
	const words = parts.flatMap((part) =>
		part.type === "text" ? [part.text ?? ""] : part.type === "image" ? ["[image]"] : [],
	);
	const text = words.join("\n\n").trim();
	return text === "" ? undefined : { entry: entry.id, who: person ? "person" : "bot", at: message.timestamp, text };
}

export const quoted = (said: readonly Omit<Said, "entry">[]): string =>
	said.map(({ who, text }) => `${who === "person" ? "Person" : "You"}: ${text}`).join("\n\n");

/** The last messages in the main chat's context, a long one cut; not what the bot said between two tool calls. */
export function lastSaid({ entries, contributions }: ContextView): Said[] {
	const found: Said[] = [];
	for (let at = entries.length - 1; at >= 0 && found.length < LAST; at--) {
		const said =
			contributions[at]!.length > 0 && callsOf(entries[at]!).length === 0 ? saidIn(entries[at]!) : undefined;
		if (said === undefined) continue;
		const text = said.text.length > LAST_EACH_MAX ? `${startOf(said.text, LAST_EACH_MAX)}… (cut)` : said.text;
		found.unshift({ ...said, text });
	}
	return found;
}
