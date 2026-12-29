// A bot in the coding app in a real browser: made, chatted with over several threads, and its memory changed. Set `SHOTS`
// to a folder to keep screenshots.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { botsRepository } from "./bots-folder.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The plugin on its own: the build refuses a `node_modules` with Pi Roam in it, which an installed plugin never has. */
async function pluginCopy(): Promise<string> {
	const copy = await mkdtemp(join(tmpdir(), "bots-app-"));
	for (const file of await readdir(ROOT))
		if (/\.(ts|tsx|css|json)$/.test(file) && !/^(tsconfig|biome|package-lock)/.test(file))
			await cp(join(ROOT, file), join(copy, file));
	return copy;
}

const started = Date.now();
const step = (what: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0)}s ${what}`);

it("makes a bot, cuts its chat into threads, and changes what it remembers", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await openPage(
		{ plugins: [copy, TEST_MODEL_PROVIDER], as: owner, viewport: { width: 1280, height: 800, phone: false } },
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
		// It answers by how many of its answers it sees: "First" again is a context begun anew.
		await testModelProvider(page.server, { workspace: pi, by, script: ["First.", "Second."] }, context);
		await page.open("/?app=pi.coding.app");
		await press("New bot");
		await until("the name field", `document.querySelector("#bot-name") !== null`);
		await browser.evaluate(`document.querySelector("#bot-name").focus()`);
		await browser.call("Input.insertText", { text: "Melina" });
		await shot("new-bot");
		await press("Make bot");
		await until(
			"its chat",
			`document.querySelector("[role=dialog]") === null && ${named("New thread")} !== undefined`,
		);
		assert.match(await readFile(join(repository, "melina", "AGENTS.md"), "utf8"), /^# Melina/);
		await until("one row in the sidebar", `${rows} === 1`);
		assert.equal(await browser.evaluate(`${named("New bot")} === undefined`), true);

		await say("Plan two days in Lisbon");
		await shows("First.");
		await say("Nothing fancy");
		await shows("Second.");
		await press("New thread");
		await press("Undo new thread");
		await shows("New thread undone");
		await say("And by train?");
		await shows("First.", 2);
		await press("New thread");
		await until("the mark", `document.querySelectorAll('[data-transcript-entry="abhi.bots.topic"]').length === 2`);
		await say("Move my long run to Sunday");
		await shows("First.", 3);
		assert.equal(await browser.evaluate(rows), 1);
		assert.equal(await browser.evaluate(`document.querySelectorAll('nav [aria-current="page"]').length`), 1);
		await shot("chat");

		await press("Past threads");
		await until("both threads", `${named("Continue “Plan two days in Lisbon”")} !== undefined`);
		await browser.evaluate(`document.querySelector("input[type=search]").focus()`);
		await browser.call("Input.insertText", { text: "by train" });
		await until("the match", `${count("And by train?")} >= 2 && ${count("Move my long run")} === 1`);
		await shot("past-threads");
		await browser.evaluate(
			`[...document.querySelectorAll("button")].find((e) => e.innerText.startsWith("Plan two days")).click()`,
		);
		await until("the message", `decodeURIComponent(location.href).includes("~entry")`);
		await shot("message");
		await press("Continue “Plan two days in Lisbon”");
		await shows("Back to “Plan two days in Lisbon”");
		await say("Where do we eat?");
		await shows("First.", 4);
		await shot("continued");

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
		await until("the phone's chat", `${named("New thread")} !== undefined`);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await shot("chat-phone");
		await press("Past threads");
		await until("the threads", `${named("Continue “Move my long run to Sunday”")} !== undefined`);
		await shot("past-threads-phone");
	} finally {
		await page.close(context);
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
