// The bots in the coding app in a real browser: a bot set up and chatted with, its memory edited and
// brought back, and its project made again once archived. Set `SHOTS` to a folder to keep screenshots.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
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

it("sets a bot up, chats with it, and changes what it remembers", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await openPage(
		{
			plugins: [copy, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: { width: 1200, height: 780, phone: false },
		},
		context,
	);
	const { browser } = page;
	step("server up");
	const shot = async (name: string) => {
		if (process.env.SHOTS) await browser.screenshot(`${process.env.SHOTS}/${name}.png`);
	};
	const shows = async (text: string) => {
		try {
			await Promise.race([
				browser.wait(`document.body.innerText.includes(${JSON.stringify(text)})`),
				new Promise((_, fail) => setTimeout(() => fail(new Error(`never showed ${text}`)), 40_000)),
			]);
		} catch (error) {
			await shot("failed");
			step(await browser.evaluate<string>("location.href + document.body.innerText.slice(0, 1500)"));
			throw error;
		}
		step(`shows ${text}`);
	};
	const press = (name: string) =>
		browser.evaluate(`(() => {
			const named = (e) => (e.getAttribute("aria-label") ?? e.innerText).trim() === ${JSON.stringify(name)};
			const button = [...document.querySelectorAll("button, a")].find((e) => named(e) && e.checkVisibility());
			if (!button) throw new Error("no button " + ${JSON.stringify(name)});
			button.click();
		})()`);
	try {
		await page.open("/?app=pi.coding.app");
		await shows("Bots");
		await press("Pi");
		await shows("Set up your bots");
		await shot("set-up");
		const workspace = await browser.evaluate<WorkspaceId>(`document.querySelector("select").value`);
		const by = await owner(page.server, context);
		await testModelProvider(page.server, { workspace, by, script: ["Hello from the bot."] }, context);
		await press("Set up");
		// The panel closed on Pi's project, a new chat as Pi Roam draws any, once every bot had its own.
		await browser.wait(`document.querySelector("[role=dialog]") === null`);
		await browser.wait(`document.querySelector("[contenteditable=true], textarea") !== null`);
		await shot("new-chat");
		await browser.evaluate(`document.querySelector("[contenteditable=true], textarea").focus()`);
		await browser.call("Input.insertText", { text: "What should I do today?" });
		const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
		await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...enter });
		await shows("Hello from the bot.");
		const listed = `[...document.querySelectorAll("nav a")].some((e) => e.innerText.includes("What should I do today"))`;
		await browser.wait(listed);
		await shot("chat");

		await press("Pi's memory");
		await shows("Runs moved to Sunday");
		assert.equal(await browser.evaluate(listed), true, "the sidebar stays");
		await shot("memory");
		await browser.evaluate(`document.querySelectorAll("details").forEach((each) => { each.open = true; })`);
		await press("Edit tea");
		await browser.evaluate(
			`(() => { const field = document.querySelector("[role=dialog] textarea"); field.focus(); field.select(); })()`,
		);
		await browser.call("Input.insertText", { text: "Black tea.\n" });
		await press("Save");
		await shows("Edited by hand: tea.md");
		assert.equal(await readFile(join(repository, "pi", "memory", "tea.md"), "utf8"), "Black tea.\n");
		await press("Undo: Edited by hand: tea.md");
		await shows("Green tea.");
		assert.equal(await readFile(join(repository, "pi", "memory", "tea.md"), "utf8"), "Green tea.\n");

		// A draft keeps the text it began from, however often the memory is read again before it is saved.
		await press("Edit tea");
		await browser.evaluate(`document.querySelector("[role=dialog] textarea").focus()`);
		const escapeKey = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
		await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...escapeKey });
		await browser.call("Input.insertText", { text: "Mint. " });
		const memory = join(repository, "pi", "memory");
		await writeFile(join(memory, "tea.md"), "The bot's tea.\n");
		execFileSync(join(repository, "bin", "memory"), ["save", "Tea by the bot"], { cwd: memory });
		await press("Undo: Runs moved to Sunday");
		await shows("Tea by the bot");
		await press("Save");
		await shows("The bot changed this meanwhile");
		assert.equal(await readFile(join(memory, "tea.md"), "utf8"), "The bot's tea.\n");
		await press("Cancel");

		await browser.size({ width: 390, height: 844, phone: true });
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await browser.wait(`(() => {
			const note = [...document.querySelectorAll("[role=dialog] summary")].find((e) => e.innerText.startsWith("running"));
			return note !== undefined && note.getBoundingClientRect().top < innerHeight && note.checkVisibility();
		})()`);
		await new Promise((settled) => setTimeout(settled, 600));
		await shot("memory-phone");
		await press("Close");
		await press("Projects and sessions");
		await browser.wait(
			`[...document.querySelectorAll("a")].some((e) => e.innerText === "Work" && e.checkVisibility())`,
		);
		await new Promise((settled) => setTimeout(settled, 600));
		await shot("sidebar-phone");

		// Its project archived, a bot is set up again rather than linked to a place that is gone.
		await browser.size({ width: 1200, height: 780, phone: false });
		await page.open("/?app=pi.coding.app");
		// The first "Pi" of the page is the bot's; its project's link is `/at/w/<project>`.
		const pi = `[...document.querySelectorAll("nav a")].find((e) => e.innerText === "Pi")?.getAttribute("href")`;
		await browser.wait(`${pi} !== undefined`);
		const before = await browser.evaluate<string>(pi);
		const project = new URL(before, page.origin).pathname.split("/").at(-1) as WorkspaceId;
		await (await page.server.client(by, context)).root(async (ctx) => {
			const info = (await ctx.get(Workspace, { workspace: project })).info.value;
			assert.ok(info.present && info.parent);
			const move = withTicks(await ctx.get(Workspace, { workspace: info.parent }), "move")!;
			await move.archiveWorkspace({ workspace: project, archived: true }, ctx);
		}, context);
		await browser.wait(`!${pi}.includes("${project}")`);
		const panel = await browser.evaluate<string>(pi);
		await press("Pi");
		await shows("Set up your bots");
		await press("Set up");
		await browser.wait(`document.querySelector("[role=dialog]") === null`);
		await browser.wait(`${pi} !== ${JSON.stringify(panel)} && !${pi}.includes("${project}")`);
	} finally {
		await page.close(context);
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
