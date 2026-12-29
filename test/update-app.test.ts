// The update from the live version on the page: a topic that moved to a thread beside the chat keeps its card and Undo.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { botsRepository } from "./bots-folder.ts";
import { noOldVersion, oldVersion } from "./old-version.ts";
import { codingPage } from "./page.ts";
import { run } from "./world.ts";

const MOVE = run(`const { entries } = await tools.pi__context__tools__read({ mode: "range", from: 1, limit: 50 });
	const of = (word) => entries.find(({ text }) => text?.includes(word)).entry;
	return await tools.abhi__bots__threads__move({ title: "Trip to Lisbon", messages: [of("How do I get"), of("By train")],
		note: "By train. The dates are open." })`);

it("keeps the card and the Undo of a topic that moved before the update", { skip: noOldVersion }, async () => {
	const repository = await botsRepository();
	const version = await oldVersion();
	const page = await codingPage([version.live]);
	const { browser, by, pi, until, named, press, say, shot, shows } = page;
	try {
		const script = ["By train, 40 euros.", MOVE, "Moved it."];
		const provider = await testModelProvider(page.server, { workspace: pi, by, script }, context);
		const model = { provider, model: "faux-1" as never, thinking: "off" as const };
		await page.as(by, async (ctx) =>
			(await ctx.get(version.OldBots, {})).make({ name: "Melina", model, place: pi } as never, ctx),
		);
		await page.open("/?app=pi.coding.app");
		const row = `[...document.querySelectorAll("nav a")].find((e) => e.innerText.includes("Melina"))`;
		await until("the bot", `${row} !== undefined`);
		await browser.evaluate(`${row}.click()`);
		await until("its chat", `${named("Start thread")} !== undefined`);
		await say("How do I get to Lisbon?");
		await shows("By train, 40 euros.");
		await say("Move the trip to a thread");
		await until("the card with Undo", `${named("Undo moving “Trip to Lisbon”")} !== undefined`);
		await shot("5-before-update");
		const chat = await browser.evaluate<string>("location.pathname.split('/-/')[0] + '?app=pi.coding.app'");

		await version.update();
		await page.restart();
		await page.openAgain(chat);
		await until("the card with Undo again", `${named("Undo moving “Trip to Lisbon”")} !== undefined`);
		await shows("2 messages moved to this thread");
		await shot("5-after-update");
		await press("Open thread “Trip to Lisbon”: Waits for you");
		await shows("2 messages moved here from the chat");
		await shows("By train. The dates are open.");
		await page.openAgain(chat);
		await press("Undo moving “Trip to Lisbon”");
		await shows("“Trip to Lisbon” is back in this chat");
		await page.openAgain(chat);
		await shows("Moved back to this chat. The thread keeps its copy.");
		assert.equal(await browser.evaluate(`${named("Undo moving “Trip to Lisbon”")} === undefined`), true);
		await shot("5-undone");
	} finally {
		await page.close();
		await version.close();
		await rm(repository, { recursive: true, force: true });
	}
});
