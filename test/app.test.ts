// A bot in the coding app in a real browser: made, its threads working beside its chat, and its memory changed. Set `SHOTS`
// to a folder to keep screenshots.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	callAnswer,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { botsRepository } from "./bots-folder.ts";
import { OldChat } from "./old-chat/contract.ts";
import { pluginCopy } from "./plugin-copy.ts";

const OLD_CHAT = fileURLToPath(new URL("old-chat", import.meta.url));

const SPAWN = `return await tools.pi__subagents__tools__spawn({ name: "Compare trains", task: "Compare them" })`;

// As a bot would: it reads the chat for the ids of what is about the topic.
const MOVE = `const { entries } = await tools.pi__context__tools__read({ mode: "range", from: 1, limit: 50 });
const at = entries.findIndex(({ text }) => text === "And the trains?");
return await tools.abhi__bots__threads__move({
	title: "Trains", messages: entries.slice(at, at + 2).map(({ entry }) => entry), note: "Nothing booked yet.",
})`;

const started = Date.now();
const step = (what: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0)}s ${what}`);

it("makes a bot, runs threads beside its chat, and changes what it remembers", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await openPage(
		{
			plugins: [copy, OLD_CHAT, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: { width: 1280, height: 800, phone: false },
		},
		context,
	);
	const { browser } = page;
	step("server up");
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
			step(await browser.evaluate<string>("location.href + document.body.innerText.slice(0, 2500)"));
			throw error;
		}
		step(what);
	};
	const count = (text: string) => `document.body.innerText.split(${JSON.stringify(text)}).length - 1`;
	const shows = (text: string, times = 1) => until(`shows ${text}`, `${count(text)} >= ${times}`);
	const named = (name: string) =>
		`[...document.querySelectorAll("button, a")].find((e) =>
			(e.getAttribute("aria-label") ?? e.innerText).trim() === ${JSON.stringify(name)} && e.checkVisibility())`;
	const press = async (name: string) => {
		await until(`offers ${name}`, `${named(name)}?.disabled === false || ${named(name)}?.href !== undefined`);
		await browser.evaluate(`${named(name)}.click()`);
	};
	const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
	const say = async (text: string) => {
		await browser.evaluate(`document.querySelector("[contenteditable=true]").focus()`);
		await browser.call("Input.insertText", { text });
		await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...enter });
	};
	const rows = `[...document.querySelectorAll("nav a")].filter((e) => e.innerText.includes("Melina")).length`;
	try {
		const by = await owner(page.server, context);
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		// Each chat first waits for a file: the main chat, the first to ask, for `main`, any thread for `thread`.
		const wait = `cd "${repository}"; mkdir asked 2>/dev/null && file=main || file=thread; until [ -e $file ]; do sleep 0.1; done`;
		const script = [
			callAnswer("bash", { command: wait }),
			"First.",
			"Second.",
			callAnswer("codemode", { code: SPAWN }),
			"Third.",
			"Third.",
			callAnswer("codemode", { code: MOVE }),
			"Moved.",
		];
		await testModelProvider(page.server, { workspace: pi, by, script }, context);
		await page.open("/?app=pi.coding.app");
		await press("New bot");
		await until("the name field", `document.querySelector("#bot-name") !== null`);
		await browser.evaluate(`document.querySelector("#bot-name").focus()`);
		await browser.call("Input.insertText", { text: "Melina" });
		await shot("new-bot");
		await press("Make bot");
		await until(
			"its chat",
			`document.querySelector("[role=dialog]") === null && ${named("Start thread")} !== undefined`,
		);
		assert.match(await readFile(join(repository, "melina", "AGENTS.md"), "utf8"), /^# Melina/);
		await until("one row in the sidebar", `${rows} === 1`);
		assert.equal(await browser.evaluate(`${named("New bot")} === undefined`), true);

		const type = async (text: string) => {
			await browser.evaluate(`document.querySelector("[contenteditable=true]").focus()`);
			await browser.call("Input.insertText", { text });
		};
		const card = (title: string, state: string) => named(`Open thread “${title}”: ${state}`);
		const rail = (title: string, state: string) =>
			`[...document.querySelectorAll("nav a")].some((e) => [e.innerText, ...[...e.querySelectorAll("[role=img]")].map((mark) => mark.ariaLabel)].join(" ").replace(/\\s+/g, " ").trim() === ${JSON.stringify(`${title} ${state}`.trim())})`;

		// A thread that asks for nothing is not in the sidebar; with none left, neither is their group.
		const unlisted = (title: string) =>
			`![...document.querySelectorAll("nav a")].some((e) => e.innerText.includes(${JSON.stringify(title)}))`;
		const noGroup = `!document.querySelector("nav").innerText.includes("Melina's threads")`;

		// A thread runs to its end while the main chat works on its own answer.
		await say("What is open from yesterday?");
		await until(
			"the main chat at work",
			`document.body.innerText.includes("What is open") && ${named("Stop")} !== undefined`,
		);
		await type("Tidy the reading list");
		await press("Start thread");
		await until("the thread at work", rail("Tidy the reading list", "Working"));
		await until("an empty composer", `document.querySelector("[contenteditable=true]").innerText.trim() === ""`);
		await shot("both-working");
		await writeFile(join(repository, "thread"), "");
		await until("its answer in the sidebar", rail("Tidy the reading list", "New"));
		assert.equal(await browser.evaluate(count("First.")), 0, "the main chat has not answered yet");
		await writeFile(join(repository, "main"), "");
		await until("the thread's card", `${card("Tidy the reading list", "New result")} !== undefined`);
		await shows("First.", 2);
		await shot("new-result");

		// Opened from its card beside the chat, with what it knows from there, it is seen; a reply is answered there, and the card follows.
		await press("Open thread “Tidy the reading list”: New result");
		await until("both composers", `document.querySelectorAll("[contenteditable=true]").length === 2`);
		await until("the thread seen", unlisted("Tidy the reading list"));
		assert.equal(await browser.evaluate(`${count("Start thread")}`), 1, "only the main chat starts threads");
		await shows("Knows the chat's last message");
		await shot("beside");
		await browser.evaluate(`[...document.querySelectorAll("[contenteditable=true]")].at(-1).focus()`);
		await browser.call("Input.insertText", { text: "Shorter, please" });
		await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...enter });
		await until("the reply on the card", `${card("Tidy the reading list", "Done")}?.innerText.includes("Second.")`);
		await until("still seen", unlisted("Tidy the reading list"));
		await shot("replied");

		// From the sidebar, after a reload: what was seen stays so.
		const chat = await browser.evaluate<string>("location.pathname.split('/-/')[0] + '?app=pi.coding.app'");
		await page.open(chat);
		await until("the card again", `${card("Tidy the reading list", "Done")} !== undefined`);

		// One the bot starts itself: the subagents plugin's card and report in the chat, and a row like the others.
		await say("And the trains?");
		await until("the answer", `${count("Second.")} >= 2`);
		await say("Compare them");
		await until("the bot's own thread", rail("Compare trains", "New"));
		await shows("Third.");
		await shot("started-by-bot");
		await browser.evaluate(
			`[...document.querySelectorAll("nav a")].find((e) => e.innerText.includes("Compare trains")).click()`,
		);
		await until("it seen, from the sidebar", unlisted("Compare trains"));
		await until("it beside the chat", `document.querySelectorAll("[contenteditable=true]").length === 2`);
		await shot("from-sidebar");

		// A prompt template is filled in, as Send does; and a card shows its thread at work with Pi Roam's own mark.
		const prompts = join(repository, "melina", "memory", ".pi");
		await mkdir(join(prompts, "prompts"), { recursive: true });
		await writeFile(join(prompts, "prompts", "books.md"), "List books about $1, please.\n");
		await rm(join(repository, "thread"));
		await browser.evaluate(`document.querySelector("[contenteditable=true]").focus()`);
		await browser.call("Input.insertText", { text: "/books sea" });
		await press("Start thread");
		await until(
			"the mark on the card",
			`${card("/books sea", "Working")}?.querySelector("[role=img][aria-label=Working]") !== null`,
		);
		await until("the mark in the sidebar", rail("/books sea", "Working"));
		await shot("working-marks");
		await press("Open thread “/books sea”: Working");
		await shows("List books about sea, please.");
		await writeFile(join(repository, "thread"), "");
		await rm(prompts, { recursive: true });
		await until("it done", unlisted("/books sea"));
		await until("no threads in the sidebar", noGroup);

		// Every thread is in the panel: found by title or by what was said, archived and brought back.
		await press("Threads");
		const panel = (title: string) => named(`Archive “${title}”`);
		await until(
			"all three",
			`${panel("Tidy the reading list")} && ${panel("Compare trains")} && ${panel("/books sea")}`,
		);
		await shot("panel");
		const search = async (text: string) => {
			await browser.evaluate(
				`(() => { const e = document.querySelector("input[type=search]"); e.focus(); e.select(); })()`,
			);
			await browser.call("Input.insertText", { text });
		};
		await search("shorter");
		await until("the one it was said in", `${panel("Tidy the reading list")} && !${panel("Compare trains")}`);
		await shows("Shorter, please");
		await shot("panel-search");
		await search("compare");
		await until("the one by its title", `${panel("Compare trains")} && !${panel("Tidy the reading list")}`);
		await press("Archive “Compare trains”");
		await press("Restore “Compare trains”");
		await until("it back", `${panel("Compare trains")} !== undefined`);

		// The sidebar lists five and says how many more; its last link opens the panel.
		await rm(join(repository, "thread"));
		await browser.evaluate(
			`[...document.querySelectorAll("[role=tab]")].find((e) => e.innerText.trim() === "Chat")?.click()`,
		);
		for (let n = 1; n <= 6; n++) {
			await type(`Job ${n}`);
			await press("Start thread");
			await until("an empty composer", `document.querySelector("[contenteditable=true]").innerText.trim() === ""`);
		}
		await until("one more", `[...document.querySelectorAll("nav a")].some((e) => e.innerText.trim() === "1 more")`);
		assert.equal(
			await browser.evaluate(
				`[...document.querySelectorAll("nav a")].filter((e) => /^Job/.test(e.innerText)).length`,
			),
			5,
		);
		await shot("sidebar-more");
		await browser.evaluate(
			`[...document.querySelectorAll("nav a")].find((e) => e.innerText.trim() === "All threads").click()`,
		);
		await until("the panel", `document.querySelector("input[type=search]")?.checkVisibility() === true`);
		await search("job");
		await until("the sixth", `${panel("Job 1")} !== undefined`);
		await writeFile(join(repository, "thread"), "");

		// A topic moved to a thread by the bot: the chat keeps showing it and says so, the thread starts with it, and Undo.
		await until("the chat at rest", `${unlisted("Job 1")} || ${rail("Job 1", "New")}`);
		await say("Move the trains to a thread");
		await until("its card", `${named("Undo moving “Trains”")} !== undefined`);
		await shows("2 messages moved to this thread");
		await shows("And the trains?");
		await shot("moved");
		await browser.evaluate(
			`[...document.querySelectorAll("button")].find((e) => e.ariaLabel?.startsWith("Open thread “Trains”")).click()`,
		);
		await shows("2 messages moved here from the chat");
		await shows("Nothing booked yet.");
		await shot("moved-thread");
		await press("Undo moving “Trains”");
		await shows("“Trains” is back in this chat");
		await shows("Undone: the bot has these messages in this chat again.");
		await shot("moved-back");

		// Marks and messages from before.
		const [bot] = await page.server.host.root(async (ctx) => (await ctx.get(Bots, {})).bots.value, context, {
			principal: by,
		});
		await page.server.host.root(async (ctx) => (await ctx.get(OldChat, { session: bot!.session })).cut(ctx), context);
		await shows("New thread");
		await shows("Back to “Plan two days in Lisbon”");
		await shows("New thread undone");
		await shows("Move the trains to a thread");
		assert.equal(
			await browser.evaluate(`${named("New thread")} === undefined && ${named("Past threads")} === undefined`),
			true,
		);
		await shot("old-marks");

		// Its memory: an edit, its undo, and a draft that doesn't overwrite what the bot saved meanwhile.
		const memory = join(repository, "melina", "memory");
		const save = async (text: string, what: string) => {
			await writeFile(join(memory, "tea.md"), text);
			await writeFile(join(memory, "AGENTS.md"), "# Melina's memory\n\n## Index\n\n- [tea.md](tea.md): tea\n");
			execFileSync(join(repository, "bin", "memory"), ["save", what], { cwd: memory });
		};
		await save("Green tea.\n", "Tea");
		await press("Memory");
		await until("the note", `document.querySelector("details") !== null`);
		await browser.evaluate(`document.querySelector("details").open = true`);
		await shot("memory");
		await press("Edit tea");
		await until("the draft", `document.querySelector("details textarea") !== null`);
		await browser.evaluate(
			`(() => { const field = document.querySelector("details textarea"); field.focus(); field.select(); })()`,
		);
		await browser.call("Input.insertText", { text: "Black tea.\n" });
		await press("Save");
		await shows("Edited by hand: tea.md");
		assert.equal(await readFile(join(memory, "tea.md"), "utf8"), "Black tea.\n");
		await press("Edit tea");
		await until("the draft", `document.querySelector("details textarea") !== null`);
		await save("The bot's tea.\n", "Tea by the bot");
		await press("Save");
		await shows("The bot changed this meanwhile");
		assert.equal(await readFile(join(memory, "tea.md"), "utf8"), "The bot's tea.\n");

		await browser.size({ width: 390, height: 844, phone: true });
		await page.open(await browser.evaluate<string>("location.pathname.split('/-/')[0] + '?app=pi.coding.app'"));
		await until("the phone's chat", `${named("Start thread")} !== undefined`);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await shot("chat-phone");
		await press("Open thread “Trains”: Waits for you");
		await until(
			"the thread alone",
			`document.querySelectorAll("[contenteditable=true]").length === 1 && ${named("Start thread")} === undefined`,
		);
		await shot("thread-phone");
	} finally {
		await page.close(context);
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
