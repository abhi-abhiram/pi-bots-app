// When what is written asks a bot for something, and when it only talks about one.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { SessionMention } from "@earendil-works/pi-roam/v1/sessions";
import { askedOf, type Named } from "../copies-ask.ts";
import { BotMention } from "../copies-contract.ts";

const bot = (id: string, name: string): Named => ({ id, name, session: `s-${id}` as SessionId });
const BOTS = [bot("sam", "Sam"), bot("sam-two", "Sam Two"), bot("project-manager", "Project manager")];
const chip = (type: string, subject: unknown) => ({ kind: "mention", id: "1", label: "x", type, subject });
const PM = chip(BotMention.name, { bot: "project-manager" });
const asked = (...written: Parameters<typeof askedOf>[0]) => {
	const found = askedOf(written, BOTS);
	return found && [found.bot.id, ...found.rest];
};

it("asks the bot a message begins with, picked or typed", () => {
	assert.deepEqual(asked(PM, " check the PRs"), ["project-manager", " check the PRs"]);
	assert.deepEqual(asked("  ", PM, " go"), ["project-manager", " go"]);
	assert.deepEqual(asked("@project Manager, check the PRs"), ["project-manager", "check the PRs"]);
	assert.deepEqual(asked("@Sam Two go"), ["sam-two", "go"]);
	assert.deepEqual(asked(chip(SessionMention.name, { session: "s-sam" }), " go"), ["sam", " go"]);
	const file = chip("pi.files.file", { path: "/a" });
	assert.deepEqual(asked(PM, " read ", file), ["project-manager", " read ", file]);
});

it("leaves alone a bot talked about, named without a task, or unknown", () => {
	assert.equal(asked("what did ", PM, " say?"), undefined);
	assert.equal(asked("Ask @Sam to go"), undefined);
	assert.equal(asked(PM), undefined);
	assert.equal(asked(PM, " ?"), undefined);
	assert.equal(asked("@Samuel go"), undefined);
	assert.equal(asked("@Ann go"), undefined);
	assert.equal(asked(chip(SessionMention.name, { session: "other" }), " go"), undefined);
	assert.equal(asked(), undefined);
});
