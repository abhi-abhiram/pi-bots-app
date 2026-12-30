// The sessions a chat's agent opened or gave work to, in a real browser: in the chat's list beside the bots' copies. Set `SHOTS` to a folder to keep screenshots.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	sessionOf,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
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

it("lists the sessions an agent opened or gave work to beside the bots' copies", async () => {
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
	const STATES: Record<string, string> = { Working: "working" };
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
		const session = async (name: string, script: readonly string[], place = pi): Promise<SessionId> => {
			const provider = await testModelProvider(page.server, { workspace: pi, by, script, name: uuidv7() }, context);
			const input = {
				model: { provider, model: "faux-1" as ModelId, thinking: "off" },
				shared: place !== pi,
			} as const;
			const args = { workspace: place, name, input, by: { kind: "person", person: by.person } } as const;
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
		const run = (code: string) => callAnswer("codemode", { code });
		const project = await asServer(async (ctx) => {
			const args = {
				workspace: pi,
				name: "Shop",
				input: { folder: repository },
				by: { kind: "person", person: by.person },
			};
			return (await makeWorkspace(await ctx.get(Things, {}), Project, args as never, ctx)).workspace;
		}, context);
		const login = await session("Fix login", [wait, "Fixed."], project);
		const ask = `return await tools.pi__things__workspace__ask({ question: "Which colour?" })`;
		const header = await session("New header", [run(ask), "I asked."], project);
		const send = (to: SessionId, message: string) =>
			run(`return await tools.pi__agent_to_agent__messages__send({ session: "${to}", message: "${message}" })`);
		const open = `return await tools.pi__sessions__session__make({ workspace: "${project}", name: "Release notes", shared: true })`;
		const chat = await session("Webshop", [
			send(login, "Fix it"),
			send(header, "Make one"),
			run(open),
			"Handed out.",
		]);
		await page.server.host.root(
			async (ctx) => {
				const share = withTicks(await ctx.get(Workspace, { workspace: project }), "share")!;
				await share.setRole({ party: { kind: "agent", session: chat }, role: "admin" }, ctx);
			},
			context,
			{ principal: by },
		);
		await bot("melina", "Melina", ["Fiction too?"]);
		await page.open(`/at/w/${chat}?app=pi.coding.app`);
		await until("the composer", composers(1));
		await type("Hand it all out");
		await pressEnter();
		await shows("Handed out.");
		await until("the question on the button", says("Sessions · 1 needs you"));
		await type("@Melina find books for the train");
		await shows("Starts a copy of Melina");
		await pressEnter();
		await until("the copy's too", says("Sessions · 2 need you"));
		await page.open(`/at/w/${chat}?app=pi.coding.app`);
		await until("the same after a reload", says("Sessions · 2 need you"));
		await openList();
		const listed = () =>
			browser.evaluate<string[]>(
				`[...document.querySelectorAll("[data-session-row]")].map((e) => e.dataset.sessionRow + " " + e.innerText.replace(/\\s+/g, " ").trim())`,
			);
		await shot("attached-list");
		assert.deepEqual(await listed(), [
			"asks find books for the train Melina Needs you",
			"asks New header Shop Needs you",
			"working Fix login Shop",
			"new Release notes Shop Not started",
		]);

		// One of the agent's opens beside the chat, and is answered there.
		await browser.evaluate(`${row("Fix login", "Working")}.click()`);
		await until(
			"it beside the chat",
			`document.querySelector("[data-copy-pane='${login}']") !== null && ${composers(2)}`,
		);
		await shows("Fix login · Shop");
		await shot("attached-opened");
		await writeFile(go, "");
		await until("its answer", `document.querySelector("[data-copy-pane]").innerText.includes("Fixed.")`);
		assert.equal(await browser.evaluate(composers(2)), true, "it is the project's own: it stays open");

		// Archived, it leaves the list.
		await page.server.host.root(
			async (ctx) => {
				const move = withTicks(await ctx.get(Workspace, { workspace: project }), "move")!;
				await move.archiveWorkspace({ workspace: header, archived: true }, ctx);
			},
			context,
			{ principal: by },
		);
		await until("only the copy asks", says("Sessions · 1 needs you"));

		// The one written to lists nothing: it gave out no work.
		await page.open(`/at/w/${login}?app=pi.coding.app`);
		await until("the project's session", `${composers(1)} && document.body.innerText.includes("Fixed.")`);
		assert.equal(await browser.evaluate(`${button} === null`), true);

		// On a phone.
		await browser.size({ width: 390, height: 844, phone: true });
		await page.open(`/at/w/${chat}?app=pi.coding.app`);
		await until("the button", says("Sessions · 1 needs you"));
		await openList();
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await shot("attached-phone");
	} finally {
		await page.close(context);
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
