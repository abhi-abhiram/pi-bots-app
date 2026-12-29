// A new bot in the coding app in a real browser, and its threads that are sessions: seen right after Start, at work, with
// a new answer, opened, and one that the bot started. Set `SHOTS` to a folder to keep screenshots.
import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { callAnswer, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { ThreadStore } from "../sessions-server.ts";
import { botsRepository } from "./bots-folder.ts";
import { codingPage, PHONE } from "./page.ts";
import { pluginCopy } from "./plugin-copy.ts";
import { run } from "./world.ts";

const START = run(
	`return await tools.abhi__bots__threads__start({ title: "Packing list", task: "Write a packing list" })`,
);

it("makes a bot in a project, and shows its threads from the moment they start", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await codingPage([copy]);
	const { browser, until, named, press, type, say, shot, shows } = page;
	/** A row of "Melina's threads" and its state; the same thread is in the tree too, without one. */
	const group = `[...document.querySelectorAll("nav")].find((e) => e.innerText.startsWith("Melina's threads"))`;
	const rail = (title: string, state: string) =>
		`[...(${group}?.querySelectorAll("a, [role=link], li") ?? [])].some((e) => [e.innerText, ...[...e.querySelectorAll("[role=img]")].map((mark) => mark.ariaLabel)].join(" ").replace(/\\s+/g, " ").trim() === ${JSON.stringify(`${title} ${state}`)})`;
	const unlisted = (title: string) => `!(${group}?.innerText ?? "").includes(${JSON.stringify(title)})`;
	const empty = `document.querySelector("[contenteditable=true]").innerText.trim() === ""`;
	const melina = `[...document.querySelectorAll("nav a")].find((e) => e.innerText.trim().startsWith("Melina")).click()`;
	try {
		const go = join(repository, "go");
		const wait = callAnswer("bash", { command: `until [ -e "${go}" ]; do sleep 0.1; done` });
		const script = [wait, "The train is cheapest: 40 euros.", START, "Started it."];
		await testModelProvider(page.server, { workspace: page.pi, by: page.by, script }, context);
		await page.open("/?app=pi.coding.app");
		await press("New bot");
		await until("the name field", `document.querySelector("#bot-name") !== null`);
		await browser.evaluate(`document.querySelector("#bot-name").focus()`);
		await browser.call("Input.insertText", { text: "Melina" });
		await press("Make bot");
		await until(
			"its chat",
			`document.querySelector("[role=dialog]") === null && ${named("Start thread")} !== undefined`,
		);
		assert.match(await readFile(join(repository, "melina", "AGENTS.md"), "utf8"), /^# Melina/);
		await until("Bots in the sidebar", `document.querySelector("nav").innerText.includes("Bots")`);

		// Started while the chat answers: its card waits for the answer, the notice and the sidebar don't.
		await say("What is open?");
		await until("the chat at work", `${named("Stop")} !== undefined`);
		await type("Compare the train fares");
		await browser.evaluate(`${named("Start thread")}.click()`);
		await until("something at once", `document.body.innerText.includes("Starting…")`, 1_500);
		await until("the way to it", `${named("Open “Compare the train fares”")} !== undefined && ${empty}`);
		await until("it at work", rail("Compare the train fares", "Working"));
		await shot("2-both-working");

		// Its first answer is new though nobody opened it.
		await writeFile(go, "");
		await until("its new answer", rail("Compare the train fares", "New"));
		await until("its card", `document.querySelector("main, body").innerText.includes("A chat of its own")`);
		await until(
			"its line",
			`[...document.querySelectorAll("a")].some((e) => e.innerText.includes("Compare the train fares") && e.innerText.includes("40 euros"))`,
		);
		await shot("2-new-answer");

		// One the bot starts: new as well.
		await say("Write a packing list in a thread");
		await shows("Started it.");
		await until("the bot's own", rail("Packing list", "New"));
		await shot("2-by-the-bot");

		// Opened, it is an ordinary chat, and seen.
		await browser.evaluate(
			`[...${group}.querySelectorAll("a")].find((e) => e.innerText.includes("Compare the train fares")).click()`,
		);
		await shows("Knows the chat's last message");
		await until("it seen", unlisted("Compare the train fares"));
		assert.equal(await browser.evaluate(`${named("Start thread")} === undefined`), true, "a thread starts none");
		await shot("2-thread");

		// A start that was cut off goes on by itself while the page is open.
		await page.asServer(async (ctx) => {
			const { threads, add } = await ctx.get(ThreadStore, {});
			const { bot, chat, person, name } = threads.value.find((row) => row.person !== null)!;
			const request = `${person}:cut`;
			const left = {
				title: "Cut off",
				text: "Go on",
				session: null,
				done: false,
				given: [],
				missing: [],
				moves: false,
				held: null,
				changes: 0,
				at: Date.now(),
			};
			await add({ bot, chat, person, name, request, ...left }, ctx);
		});
		await until("it starting", `(${group}?.innerText ?? "").includes("Cut off")`);
		await until("it going on", rail("Cut off", "New"));

		await browser.size(PHONE);
		await browser.evaluate(melina);
		await until("the phone's chat", `${named("Start thread")} !== undefined`);
		await rm(go);
		await type("Find a hotel in Lisbon for three nights in May");
		await browser.evaluate(`${named("Start thread")}.click()`);
		await until("something at once", `document.body.innerText.includes("Starting…")`, 1_500);
		await until(
			"the way to it",
			`[...document.querySelectorAll("a")].some((e) => e.innerText.startsWith("Open “Find a hotel"))`,
		);
		assert.equal(await page.fits(), true);
		await shot("2-phone");
	} finally {
		await page.close();
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
