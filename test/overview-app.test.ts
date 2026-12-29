// The panel with every thread of a bot, on the page: a long list, sessions beside the subagents from before the bot had a
// project, found by title and by what was said, archived and brought back, and gone once deleted.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { makeFolder } from "../folder.ts";
import { BotStore } from "../server.ts";
import { BotThreads } from "../sessions-contract.ts";
import { ThreadStore } from "../sessions-server.ts";
import { botsRepository } from "./bots-folder.ts";
import { codingPage, PHONE } from "./page.ts";
import { pluginCopy } from "./plugin-copy.ts";

it("lists every thread, old and new, and finds, archives and forgets them", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await codingPage([copy]);
	const { browser, by, pi, until, named, press, shot, shows } = page;
	try {
		const script = ["The night train is cheapest.", "Even shorter."];
		const provider = await testModelProvider(page.server, { workspace: pi, by, script }, context);
		const model = { provider, model: "faux-1" as never, thinking: "off" as const };
		await makeFolder("melina", "Melina");
		const session = await page.asServer(async (ctx) => {
			const input = { model, shared: false } as never;
			const args = { workspace: pi, name: "Melina", input, by: { kind: "person", person: by.person } as const };
			const chat = sessionOf(
				(await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace,
			);
			await (await ctx.get(BotStore, {})).set({ id: "melina", session: chat }, ctx);
			return chat;
		});
		// A thread from before, then a project, then one that is a session, and many more.
		await page.as(by, async (ctx) =>
			(await ctx.get(Bots, {})).startThread({ session, text: "Tidy the reading list", request: "old" }, ctx),
		);
		const moved = await page.as(by, async (ctx) =>
			(await ctx.get(Bots, {})).toProject({ session, accepts: null }, ctx),
		);
		assert.ok(moved.kind === "moved");
		const { project } = moved;
		await page.as(by, async (ctx) =>
			(await ctx.get(BotThreads, {})).start({ session, text: "Compare the fares", request: "new" }, ctx),
		);
		await page.as(by, async (ctx) => {
			const maker = withTicks(await ctx.get(Workspace, { workspace: project }), "make")!;
			for (let n = 1; n <= 40; n++) {
				const title = `Job ${n}`;
				const input = { model, shared: false };
				const { workspace } = await maker.makeWorkspace({ kind: SessionWorkspace.name, name: title, input }, ctx);
				await page.asServer(async (root) =>
					(await root.get(ThreadStore, {})).add(
						{
							...{ bot: "melina", chat: session, request: `job:${n}`, title, text: "", person: null, name: "" },
							...{ moves: false, at: n, session: sessionOf(workspace), done: true },
							...{ given: [], missing: [], held: null, changes: 0 },
						},
						root,
					),
				);
			}
		});

		await page.open("/?app=pi.coding.app");
		const row = `[...document.querySelectorAll("nav a")].find((e) => e.innerText.trim().startsWith("Melina"))`;
		await until("the bot", `${row} !== undefined || document.querySelector("nav")?.innerText.includes("Bots")`);
		const address = await page.asServer(async (ctx) => {
			const { info } = await ctx.get(Workspace, { workspace: project });
			return `/w/${pi}/${info.value.present ? info.value.parent : ""}/${project}/${session}?app=pi.coding.app`;
		});
		await page.open(address);
		await press("Threads");
		const listed = `[...document.querySelectorAll("button")].filter((e) => /^(Archive|Restore) “/.test(e.ariaLabel ?? "")).length`;
		await until("the first of them", `${listed} === 30`);
		await shot("5-panel");
		await press("12 more");
		await until("all of them", `${listed} === 42`);

		const search = async (text: string) => {
			await browser.evaluate(
				`(() => { const e = document.querySelector("input[type=search]"); e.focus(); e.select(); })()`,
			);
			await browser.call("Input.insertText", { text });
		};
		const one = (name: string) => `${listed} === 1 && ${named(name)} !== undefined`;
		await search("job 37");
		await until("the one by its title", one("Archive “Job 37”"));
		await press("Archive “Job 37”");
		await press("Restore “Job 37”");
		await until("it back", one("Archive “Job 37”"));
		// What was said, in both kinds.
		await search("cheapest");
		await until(
			"both it was said in",
			`${listed} === 2 && ${named("Archive “Tidy the reading list”")} && ${named("Archive “Compare the fares”")}`,
		);
		await shot("5-search");

		// One from before opens beside the chat, as ever, and still answers.
		await search("tidy");
		await until("the old one", one("Archive “Tidy the reading list”"));
		await browser.evaluate(
			`[...document.querySelectorAll("button")].find((e) => e.innerText.startsWith("Tidy the reading list")).click()`,
		);
		await until("both composers", `document.querySelectorAll("[contenteditable=true]").length === 2`);
		await browser.evaluate(`[...document.querySelectorAll("[contenteditable=true]")].at(-1).focus()`);
		await browser.call("Input.insertText", { text: "Shorter, please" });
		await page.pressEnter();
		await shows("Even shorter.");
		await shot("5-old-thread");

		// Moved to another project, one is there still: opened from here, and archived there.
		const elsewhere = (await page.asServer(async (ctx) => (await ctx.get(ThreadStore, {})).threads.value)).find(
			({ title }) => title === "Job 39",
		)!.session!;
		await page.as(by, async (ctx) => {
			const input = { folder: repository } as never;
			const maker = { workspace: pi, name: "Elsewhere", input, by: { kind: "person", person: by.person } as const };
			const { workspace: to } = await page.asServer(async (root) =>
				makeWorkspace(await root.get(Things, {}), Project, maker, root),
			);
			const from = await ctx.get(Workspace, { workspace: project });
			await withTicks(from, "move")!.moveWorkspace({ workspace: elsewhere, to }, ctx);
		});
		await page.open(address);
		await press("Threads");
		await until("the panel again", `${listed} === 30`);
		await search("job 39");
		await until("where it is", `document.body.innerText.includes("In another project")`);
		assert.equal(await browser.evaluate(listed), 0, "neither Archive nor Restore");
		await shot("5-elsewhere");
		await browser.evaluate(
			`[...document.querySelectorAll("button")].find((e) => e.innerText.startsWith("Job 39")).click()`,
		);
		await until("it open", `location.pathname.includes("${elsewhere}")`);

		// Deleted for good, one is no longer among the archived.
		const rows = () => page.asServer(async (ctx) => (await ctx.get(ThreadStore, {})).threads.value);
		const gone = (await rows()).find(({ title }) => title === "Job 5")!.session!;
		await page.as(by, async (ctx) => {
			const place = await ctx.get(Workspace, { workspace: project });
			await withTicks(place, "move")!.removeWorkspace({ workspace: gone }, ctx);
		});
		await browser.size(PHONE);
		await page.open(address);
		await press("Threads");
		await until("the panel", `${listed} === 30`);
		await search("job 5");
		await until("it forgotten", `${listed} === 0`);
		assert.equal((await rows()).length, 40);
		assert.equal(await page.fits(), true);
		await search("");
		await browser.call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "Backspace",
			code: "Backspace",
			windowsVirtualKeyCode: 8,
		});
		await shot("5-phone");
	} finally {
		await page.close();
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
