// A bot's fresh start on a whole Pi: the server's own routine, once its clock says 07:31 in Asia/Kolkata, and what the
// person sees of it. Set `SHOTS` to a folder to keep screenshots.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { FreshStarts } from "../fresh-contract.ts";
import { dayDue } from "../fresh-times.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";

const DAY_MS = 24 * 60 * 60_000;

it("starts a bot's chat afresh in the morning, and lets its owner set when", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await openPage(
		{
			plugins: [copy, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: { width: 1280, height: 800, phone: false },
		},
		context,
	);
	const { browser } = page;
	const realNow = Date.now;
	const shot = async (name: string) => {
		await new Promise((settled) => setTimeout(settled, 500));
		if (process.env.SHOTS) await browser.screenshot(`${process.env.SHOTS}/${name}.png`);
	};
	const until = async (what: string, expression: string, ms = 40_000) => {
		try {
			await Promise.race([
				browser.wait(expression),
				new Promise((_, fail) => setTimeout(() => fail(new Error(`never: ${what}`)), ms)),
			]);
		} catch (error) {
			await shot("failed");
			console.log(await browser.evaluate<string>("document.body.innerText.slice(0, 2500)"));
			throw error;
		}
	};
	const shows = (text: string, ms?: number) =>
		until(`shows ${text}`, `document.body.innerText.includes(${JSON.stringify(text)})`, ms);
	const named = (name: string) =>
		`[...document.querySelectorAll("button, a, input, [role=switch]")].find((e) =>
			(e.getAttribute("aria-label") ?? e.innerText).trim() === ${JSON.stringify(name)} && e.checkVisibility())`;
	const press = async (name: string) => {
		await until(`offers ${name}`, `${named(name)} !== undefined`);
		await browser.evaluate(`${named(name)}.click()`);
	};
	const enter = { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
	const say = async (text: string) => {
		await browser.evaluate(`document.querySelector("[contenteditable=true]").focus()`);
		await browser.call("Input.insertText", { text });
		await browser.call("Input.dispatchKeyEvent", enter);
	};
	try {
		const by = await owner(page.server, context);
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const script = ["Two days, then.", "Lisbon: book the hotel for May.", "Good morning."];
		await testModelProvider(page.server, { workspace: pi, by, script }, context);
		await page.open("/?app=pi.coding.app");
		await press("New bot");
		await until("the name field", `document.querySelector("#bot-name") !== null`);
		await browser.evaluate(`document.querySelector("#bot-name").focus()`);
		await browser.call("Input.insertText", { text: "Ada" });
		await press("Make bot");
		await until("its chat", `${named("Start thread")} !== undefined`);
		await say("Plan Lisbon");
		await shows("Two days, then.");

		const asOwner = <T>(read: Parameters<typeof page.server.host.root<T>>[0]) =>
			page.server.host.root(read, context, { principal: by });
		const [bot] = await asOwner(async (ctx) => (await ctx.get(Bots, {})).bots.value);
		const rules = () => asOwner(async (ctx) => (await ctx.get(FreshStarts, {})).rules.value);
		const { session } = bot!;
		assert.deepEqual(await rules(), [{ session, on: true, at: "07:30", timeZone: "Asia/Kolkata" }]);

		// The routine looks every 20 seconds; its first look only notes the day.
		await new Promise((settled) => setTimeout(settled, 25_000));
		const today = dayDue(realNow(), "00:00", "Asia/Kolkata");
		const morning = Date.parse(`${today}T07:31:00+05:30`) + DAY_MS;
		const ahead = morning - realNow();
		Date.now = () => realNow() + ahead;
		await shows("New day · ", 60_000);
		Date.now = realNow;
		await shows("Lisbon: book the hotel for May.");
		await shows("Plan Lisbon");
		await shot("new-day");

		// What Session notifications reads of the newest answer: a plugin asked for it, so no phone is told.
		const { answers } = await page.server.host.root(
			async (ctx) => (await ctx.get(SessionControl, { session })).answer({ entries: 10 }, ctx),
			context,
		);
		assert.equal(answers.at(-1)?.author?.kind, "plugin");

		await press("Memory");
		await until("the setting", `${named("Time")} !== undefined`);
		await shot("setting");
		const type = async (field: string, text: string) => {
			await browser.evaluate(`(() => { const e = ${named(field)}; e.focus(); e.select(); })()`);
			await browser.call("Input.insertText", { text });
			await browser.evaluate("document.activeElement.blur()");
		};
		await type("Time", "7.15");
		await shows("Write the time like 07:30");
		await type("Time", "07:15");
		await until("no error", `!document.body.innerText.includes("Write the time")`);
		await type("Time zone", "India");
		await shows("No such time zone");
		await type("Time zone", "Europe/Paris");
		await until("no error", `!document.body.innerText.includes("No such time zone")`);
		assert.deepEqual(await rules(), [{ session, on: true, at: "07:15", timeZone: "Europe/Paris" }]);
		await browser.evaluate(`document.querySelector("[role=switch]").click()`);
		await until("no time", `${named("Time")} === undefined`);
		assert.equal((await rules())[0]!.on, false);
		await browser.size({ width: 390, height: 844, phone: true });
		await shot("setting-phone");
	} finally {
		Date.now = realNow;
		await page.close(context);
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
