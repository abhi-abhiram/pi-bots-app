// The bots in the coding app in a real browser: a bot set up and chatted with, and its memory edited, forgotten and brought back. Set
// `SHOTS` to a folder to keep screenshots.
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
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
	} finally {
		await page.close(context);
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
