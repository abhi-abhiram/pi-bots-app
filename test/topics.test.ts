// A chat's entries as topics, and what a topic picked up again gives the bot.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { againText, listed, topicsOf } from "../topics.ts";

/** Entries as Durable stores them, numbered from 1; what these tests don't read is left out. */
const chat = (...entries: readonly object[]): EntryRecord[] =>
	entries.map((entry, at) => ({ id: at + 1, ...entry }) as unknown as EntryRecord);
const said = (role: "user" | "assistant", text: string) => ({
	kind: `pi.${role}`,
	model: [{ role, content: [{ type: "text", text }], timestamp: Date.UTC(2026, 11, 29) }],
});
// These are the persisted entry kinds, independent of the display wording.
const begun = (from: string | null = null) => ({ kind: "abhi.bots.topic", data: { from } });

const LISBON = [said("user", "Plan two days in Lisbon"), said("assistant", "Start in Alfama.")];

it("cuts a chat at each new topic, the newest first, and leaves out an empty one", () => {
	const topics = topicsOf(chat(...LISBON, begun(), said("user", "Move my run"), said("assistant", "Done."), begun()));
	assert.deepEqual(
		listed(topics, "").map(({ id, title, line, entry, current }) => [id, title, line, entry, current]),
		[
			[3, "Move my run", "Done.", 4, false],
			[0, "Plan two days in Lisbon", "Start in Alfama.", 1, false],
		],
	);
});

it("goes on with the topic before one taken back", () => {
	const undone = { kind: "abhi.bots.taken-back", data: { topic: 3 } };
	const topics = topicsOf(chat(...LISBON, begun(), undone, said("user", "By train?")));
	assert.deepEqual(
		topics.map((topic) => topic.said.length),
		[3],
	);
});

it("finds a topic by its words, at the message that has them", () => {
	const topics = topicsOf(chat(...LISBON, begun(), said("user", "Move my run")));
	assert.deepEqual(
		listed(topics, "ALFAMA").map(({ entry, line }) => [entry, line]),
		[[2, "Start in Alfama."]],
	);
	assert.deepEqual(listed(topics, "tea"), []);
});

it("gives the bot a topic's words again, the end of a long one", () => {
	const [lisbon] = topicsOf(chat(...LISBON));
	assert.match(
		againText(lisbon!),
		/went back to a thread from 2026-12-29[\s\S]*Person: Plan two days in Lisbon\n\nYou: Start in Alfama\./,
	);
	const [long] = topicsOf(chat(said("user", "x".repeat(50_000)), said("assistant", "The end.")));
	assert.ok(againText(long!).length < 41_000);
	assert.match(againText(long!), /beginning is left out[\s\S]*The end\./);
});
