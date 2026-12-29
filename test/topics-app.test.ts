// A topic moved to a thread on the page: its card with Undo in the chat, the thread it moved to, and both after a reload.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { botsRepository } from "./bots-folder.ts";
import { codingPage, DESKTOP, PHONE } from "./page.ts";
import { pluginCopy } from "./plugin-copy.ts";
import { run } from "./world.ts";

const MOVE = run(`const { entries } = await tools.pi__context__tools__read({ mode: "range", from: 1, limit: 50 });
	const of = (word) => entries.find(({ text }) => text?.includes(word)).entry;
	return await tools.abhi__bots__threads__move({ title: "Trip to Lisbon", messages: [of("How do I get"), of("By train")],
		note: "By train. The dates are open." })`);

it("shows a moved topic with Undo, and the thread it went to", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await codingPage([copy]);
	const { browser, by, pi, until, named, press, say, shot, shows } = page;
	try {
		const script = ["By train, 40 euros.", MOVE, "Moved it."];
		const provider = await testModelProvider(page.server, { workspace: pi, by, script }, context);
		const model = { provider, model: "faux-1" as never, thinking: "off" as const };
		await page.as(by, async (ctx) => (await ctx.get(Bots, {})).make({ name: "Melina", model }, ctx));
		await page.open("/?app=pi.coding.app");
		const row = `[...document.querySelectorAll("nav a")].find((e) => e.innerText.includes("Melina"))`;
		await until("the bot", `${row} !== undefined`);
		await browser.evaluate(`${row}.click()`);
		await until("its chat", `${named("Start thread")} !== undefined`);
		await say("How do I get to Lisbon?");
		await shows("By train, 40 euros.");
		await say("Move the trip to a thread");
		await until("the card with Undo", `${named("Undo moving “Trip to Lisbon”")} !== undefined`);
		await shows("2 messages moved to this thread");
		await shot("4-moved");
		const chat = await browser.evaluate<string>("location.pathname.split('/-/')[0] + '?app=pi.coding.app'");

		const card = `[...document.querySelectorAll("a")].find((e) => e.innerText.includes("2 messages moved to this thread"))`;
		await browser.evaluate(`${card}.click()`);
		await shows("2 messages moved here from the chat");
		await shows("By train. The dates are open.");
		await shot("4-thread");
		await browser.size(PHONE);
		assert.equal(await page.fits(), true);
		await shot("4-thread-phone");
		await browser.size(DESKTOP);

		await page.open(chat);
		await press("Undo moving “Trip to Lisbon”");
		await shows("“Trip to Lisbon” is back in this chat");
		await page.open(chat);
		await shows("Moved back to this chat. The thread keeps its copy.");
		assert.equal(await browser.evaluate(`${named("Undo moving “Trip to Lisbon”")} === undefined`), true);
		await shot("4-undone");
	} finally {
		await page.close();
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
