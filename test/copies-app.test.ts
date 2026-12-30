// Asking a bot from another chat, in a real browser: its copy shows beside the chat, closes by itself once it is done, and
// stays with a question. Set `SHOTS` to a folder to keep screenshots.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, type SessionId, sessionOf, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { BotStore } from "../bot-store.ts";
import { makeFolder } from "../folder.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";

const RESULT = "1. **Why We Sleep**\n2. **The Sleep Book**\n3. **Say Good Night to Insomnia**";

it("asks a bot from another chat, beside which its copy works and closes", async () => {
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
	const shot = async (name: string) => {
		await new Promise((settled) => setTimeout(settled, 500));
		if (process.env.SHOTS) await browser.screenshot(`${process.env.SHOTS}/${name}.png`);
	};
	const until = async (what: string, expression: string) => {
		try {
			await Promise.race([
				browser.wait(expression),
				new Promise((_, fail) => setTimeout(() => fail(new Error(`never: ${what}`)), 40_000)),
			]);
		} catch (error) {
			await shot("failed");
			console.log(await browser.evaluate<string>("location.href + document.body.innerText.slice(0, 2500)"));
			throw error;
		}
	};
	const shows = (text: string) => until(`shows ${text}`, `document.body.innerText.includes(${JSON.stringify(text)})`);
	const type = async (text: string, at = 0) => {
		await browser.evaluate(`[...document.querySelectorAll("[contenteditable=true]")].at(${at}).focus()`);
		await browser.call("Input.insertText", { text });
	};
	const enter = { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
	const pressEnter = () => browser.call("Input.dispatchKeyEvent", enter);
	const composers = (count: number) => `document.querySelectorAll("[contenteditable=true]").length === ${count}`;
	const button = `document.querySelector("[data-sessions-button]")`;
	const says = (words: string) => `${button}?.innerText.replace(/\\s+/g, " ").trim() === ${JSON.stringify(words)}`;
	const STATES: Record<string, string> = { "Needs you": "asks", Done: "done" };
	const row = (task: string, state: string) =>
		`[...document.querySelectorAll("[data-session-row=${STATES[state]}]")].find((e) => e.innerText.includes(${JSON.stringify(task)}))`;
	const openList = async () => {
		await browser.evaluate(`${button}.click()`);
		await until("the list", `document.querySelector("[data-sessions-list]")?.checkVisibility() === true`);
	};
	try {
		const by = await owner(page.server, context);
		const asServer = page.server.host.root.bind(page.server.host);
		const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const session = async (name: string, script: readonly string[]): Promise<SessionId> => {
			const provider = await testModelProvider(page.server, { workspace: pi, by, script, name: uuidv7() }, context);
			const input = { model: { provider, model: "faux-1" as ModelId, thinking: "off" }, shared: false } as const;
			const args = { workspace: pi, name, input, by: { kind: "person", person: by.person } } as const;
			return asServer(
				async (ctx) =>
					sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace),
				context,
			);
		};
		const bot = async (id: string, name: string, script: readonly string[]) => {
			await makeFolder(id, name);
			const chat = await session(name, script);
			await asServer(async (ctx) => (await ctx.get(BotStore, {})).set({ id, session: chat }, ctx), context);
			return chat;
		};
		const go = join(repository, "go");
		const wait = callAnswer("bash", { command: `until [ -e "${go}" ]; do sleep 0.1; done` });
		const manager = await bot("project-manager", "Project manager", [
			wait,
			callAnswer("finish_task", { result: RESULT }),
		]);
		await bot("melina", "Melina", ["Fiction too?", callAnswer("finish_task", { result: "Two novels." })]);
		const chat = await session("Webshop", ["The chat's own answer."]);
		await page.open(`/at/w/${chat}?app=pi.coding.app`);
		await until("the composer", composers(1));
		assert.equal(await browser.evaluate(`${button} === null`), true, "no button before a session was started here");

		// Picked from the list, then the task.
		await type("@Proj");
		await until(
			"the bot in the list",
			`[...document.querySelectorAll("[role=option]")].some((e) => e.innerText.includes("Project manager"))`,
		);
		await shot("list");
		await pressEnter();
		await until(
			"its chip",
			`document.querySelector("[contenteditable=true]").innerText.replace(/\\s+/g, " ").includes("@ Project manager")`,
		);
		await type("find three good books on sleep");
		await shows("Starts a copy of Project manager");
		await shot("asking");
		await pressEnter();
		await until("the copy beside the chat", `${composers(2)} && document.querySelector("[data-copy-pane]") !== null`);
		await until("it on the button", says("Sessions · 1 working"));
		await until("an empty composer", `document.querySelector("[contenteditable=true]").innerText.trim() === ""`);
		await until(
			"the task in the copy",
			`document.querySelector("[data-copy-pane]").innerText.includes("find three good books")`,
		);
		await shot("working");
		await writeFile(go, "");
		await until("the result in the chat", `document.querySelectorAll("[data-copy-result] li").length === 3`);
		await until("the copy's view closed", `${composers(1)} && document.querySelector("[data-copy-pane]") === null`);
		await until("nothing to say on the button", says("Sessions"));
		assert.equal(
			await browser.evaluate(`document.body.innerText.includes("The chat's own answer.")`),
			false,
			"this chat was not asked",
		);
		await shot("done");

		// Done, it opens from the list with what it handed in, and stays until it is closed.
		await openList();
		await browser.evaluate(`${row("find three good books on sleep", "Done")}.click()`);
		await until("its result", `document.querySelectorAll("[data-copy-done] li").length === 3`);
		await until("the list closed", `document.querySelector("[data-sessions-list]") === null`);
		await shot("done-opened");
		await page.open(`/at/w/${chat}?app=pi.coding.app`);
		await until("the chat again", `${composers(1)} && ${says("Sessions")}`);

		// Typed out and sent with the button; it asks, so it stays, and is answered there.
		await type("@Melina find books for the train");
		await shows("Starts a copy of Melina");
		await browser.evaluate(`document.querySelector("[data-composer-send]").click()`);
		await until("the copy beside the chat", composers(2));
		await until("it on the button", says("Sessions · 1 needs you"));
		await shows("Fiction too?");
		await openList();
		await until(
			"both",
			`${row("find books for the train", "Needs you")} && ${row("find three good books on sleep", "Done")}`,
		);
		await shot("list-open");
		await browser.evaluate(`${row("find books for the train", "Needs you")}.click()`);
		await until("still one of it", composers(2));
		await shot("asks");
		await type("Yes", -1);
		await pressEnter();
		await shows("Two novels.");
		await until("the copy's view closed", composers(1));

		// Talked about, it is a mention like any other.
		await type("What did @Melina");
		await type(" say?");
		assert.equal(await browser.evaluate(`document.body.innerText.includes("Starts a copy")`), false);
		await pressEnter();
		await shows("The chat's own answer.");

		// On a phone the copy takes the chat's place until it is done.
		await rm(go);
		await browser.size({ width: 390, height: 844, phone: true });
		await page.open(`/at/w/${chat}?app=pi.coding.app`);
		await until("the phone's chat", composers(1));
		await type("@Project manager once more");
		await shows("Starts a copy of Project manager");
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await shot("phone-asking");
		await browser.evaluate(`document.querySelector("[data-composer-send]").click()`);
		await until("the copy", `document.querySelector("[data-copy-pane]")?.checkVisibility() === true`);
		await shot("phone-working");
		await writeFile(go, "");
		await until("the chat again", `document.querySelector("[data-copy-pane]") === null`);
		await until("both results", `document.querySelectorAll("[data-copy-result]").length === 3`);
		assert.equal(await browser.evaluate(`document.querySelector("[data-composer-more]") === null`), true);
		await openList();
		await shot("phone-done");

		// Another chat has none of them.
		await browser.size({ width: 1280, height: 800, phone: false });
		await page.open(`/at/w/${manager}?app=pi.coding.app`);
		await until("the other chat", composers(1));
		assert.equal(await browser.evaluate(`${button} === null`), true);

		// How many work at once is beside the bot's memory.
		const memory = `[...document.querySelectorAll("button")].find((e) => e.innerText.trim() === "Memory")`;
		await until("Memory", `${memory} !== undefined`);
		await browser.evaluate(`${memory}.click()`);
		await until("the setting", `document.querySelector("[aria-label='Copies at once']")?.value === "2"`);
		const set = async (text: string) => {
			await browser.evaluate(
				`(() => { const e = document.querySelector("[aria-label='Copies at once']"); e.focus(); e.select(); e.scrollIntoView(); })()`,
			);
			await browser.call("Input.insertText", { text });
			await browser.evaluate("document.activeElement.blur()");
		};
		await set("0");
		await shows("Write a number from 1 to 10");
		await set("3");
		await until("no error", `!document.body.innerText.includes("Write a number")`);
		await shot("setting");
	} finally {
		await page.close(context);
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
