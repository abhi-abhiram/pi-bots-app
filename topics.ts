// A conversation's entries as topics, and what the bot reads when an earlier one is picked up again.
import type { EntryRecord } from "@earendil-works/pi-durable";
import { epochOf } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { TakenBackEntry, type Topic, TopicEntry } from "./contract.ts";

type Said = { readonly entry: number; readonly who: "person" | "bot"; readonly at: number; readonly text: string };

/** `id`: the entry that began it, 0 for the chat's first. `from`: the title of the topic it goes on with. */
export type TopicSpan = { readonly id: number; readonly from: string | null; readonly said: readonly Said[] };

/** The most a picked-up topic brings back, its end: about 10,000 tokens. */
const AGAIN_MAX = 40_000;

export function topicsOf(entries: readonly EntryRecord[]): readonly TopicSpan[] {
	const topics: { id: number; from: string | null; said: Said[] }[] = [{ id: 0, from: null, said: [] }];
	for (const entry of entries) {
		if (TopicEntry.is(entry)) topics.push({ id: entry.id, from: entry.data.from, said: [] });
		else if (TakenBackEntry.is(entry)) topics.pop();
		else {
			const said = saidIn(entry);
			if (said !== undefined) topics.at(-1)?.said.push(said);
		}
	}
	return topics;
}

/** What a person or the bot said in `entry`, without what Pi adds around it. */
function saidIn(entry: EntryRecord): Said | undefined {
	const message = entry.model?.[0];
	const person = message?.role === "user" && (entry.kind === INPUT_ENTRY || entry.kind === "pi.user");
	if (message === undefined || (!person && !(message.role === "assistant" && entry.kind === "pi.assistant")))
		return undefined;
	const { content } = message;
	const words =
		typeof content === "string"
			? [content]
			: (entry.kind === INPUT_ENTRY ? saidParts<(typeof content)[number]>(content, entry) : content).flatMap(
					(part) => (part.type === "text" ? [part.text] : []),
				);
	const text = words.join("\n\n").trim();
	if (text === "") return undefined;
	return { entry: entry.id, who: person ? "person" : "bot", at: epochOf(message.timestamp), text };
}

const oneLine = (text: string, max: number): string => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

export const titleOf = ({ from, said }: TopicSpan): string =>
	from ?? oneLine((said.find(({ who }) => who === "person") ?? said[0])?.text ?? "", 60);

/** The topics something was said in, the newest first; with a query, those it occurs in, at its first place. */
export function listed(topics: readonly TopicSpan[], query: string): Topic[] {
	const words = query.trim().toLowerCase();
	const rows = topics.flatMap((topic, at): Topic[] => {
		const [first] = topic.said;
		if (first === undefined) return [];
		const title = titleOf(topic);
		const hit = words === "" ? undefined : topic.said.find(({ text }) => text.toLowerCase().includes(words));
		if (words !== "" && hit === undefined && !title.toLowerCase().includes(words)) return [];
		const shown = hit ?? topic.said.find(({ who }) => who === "bot") ?? first;
		const start = hit === undefined ? 0 : Math.max(0, hit.text.toLowerCase().indexOf(words) - 30);
		const line = `${start > 0 ? "…" : ""}${oneLine(shown.text.slice(start), 120)}`;
		const entry = (hit ?? first).entry;
		return [{ id: topic.id, title, line, entry, at: first.at, current: at === topics.length - 1 }];
	});
	return rows.reverse();
}

/** What the bot reads when `topic` is picked up again: its words, the oldest left out where they are too many. */
export function againText(topic: TopicSpan): string {
	const words = topic.said.map(({ who, text }) => `${who === "person" ? "Person" : "You"}: ${text}`).join("\n\n");
	const kept = words.length > AGAIN_MAX ? `(The beginning is left out.)\n…${words.slice(-AGAIN_MAX)}` : words;
	const day = new Date(topic.said[0]?.at ?? 0).toISOString().slice(0, 10);
	return `The person went back to a thread from ${day}. This is what was said in it. Go on from here when they write; don't answer this message.\n\n<earlier_topic>\n${kept}\n</earlier_topic>`;
}
