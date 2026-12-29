// A bot's thread hands work to a project, in a real browser: the card, the session it opens and the result. Set `SHOTS`
// to a folder to keep screenshots.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import {
	callAnswer,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { HANDOFF_NAME } from "../handoff.ts";
import { BotStore } from "../server.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";

it("shows work a thread handed to a project, and its result", async () => {
	const repository = await botsRepository();
	const folder = await mkdtemp(join(tmpdir(), "handoff-"));
	const copy = await pluginCopy();
	const viewport = { width: 1280, height: 800, phone: false };
	const page = await openPage({ plugins: [copy, TEST_MODEL_PROVIDER], as: owner, viewport }, context);
	const { browser, server } = page;
	const until = (what: string, expression: string) =>
		Promise.race([
			browser.wait(expression),
			new Promise((_, fail) => setTimeout(() => fail(new Error(`never: ${what}`)), 40_000)),
		]);
	const shot = async (name: string) => {
		await new Promise((settled) => setTimeout(settled, 700));
		if (process.env.SHOTS) await browser.screenshot(`${process.env.SHOTS}/${name}.png`);
	};
	const named = (name: string) =>
		`[...document.querySelectorAll("button, a")].find((e) => (e.getAttribute("aria-label") ?? e.innerText).trim() === ${JSON.stringify(name)} && e.checkVisibility())`;
	const press = async (name: string) => {
		await until(name, `${named(name)} !== undefined && !${named(name)}.disabled`);
		await browser.evaluate(`${named(name)}.click()`);
	};
	const type = async (selector: string, text: string) => {
		await until(selector, `document.querySelector(${JSON.stringify(selector)}) !== null`);
		await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
		await browser.call("Input.insertText", { text });
	};
	try {
		const by = await owner(server, context);
		const maker = { kind: "person", person: by.person } as const;
		const things = <T>(act: (it: Parameters<typeof makeWorkspace>[0], ctx: never) => Promise<T>) =>
			server.host.root(async (ctx) => act(await ctx.get(Things, {}), ctx as never), context);
		const pi = await things((it, ctx) => it.pi({}, ctx));
		const wait = `until [ -e "${folder}/done" ]; do sleep 0.1; done`;
		const fixed = "Fixed: renamed files were skipped. All 42 tests pass.";
		const worker = await testModelProvider(
			server,
			{ workspace: pi, by, name: "Builder", script: [callAnswer("bash", { command: wait }), fixed] },
			context,
		);
		// A new bot goes to the first place: its own, not the project it hands work to.
		const mine = { folder, model: null } as never;
		await things((it, ctx) => makeWorkspace(it, Project, { workspace: pi, name: "Me", input: mine, by: maker }, ctx));
		const input = { folder, model: { provider: worker, model: "faux-1", thinking: "off" } } as never;
		const { workspace: project } = await things((it, ctx) =>
			makeWorkspace(it, Project, { workspace: pi, name: "Workspace Sync", input, by: maker }, ctx),
		);
		const args = { project, name: "Fix renamed files", brief: "Files renamed on one side are skipped. Fix it." };
		const code = `return await tools.${HANDOFF_NAME}(${JSON.stringify(args)})`;
		const script = [
			callAnswer("codemode", { code }),
			"I handed it to Workspace Sync. The result will come here.",
			"The sync no longer skips renamed files.",
		];
		// A new bot takes the last provider by name.
		await testModelProvider(server, { workspace: pi, by, name: "Talker", script }, context);

		await page.open("/?app=pi.coding.app");
		await press("New bot");
		await type("#bot-name", "Melina");
		await press("Make bot");
		await until(
			"its chat",
			`document.querySelector("[role=dialog]") === null && ${named("Start thread")} !== undefined`,
		);
		const session = await server.host.root(
			async (ctx) => (await ctx.get(BotStore, {})).bots.value[0]!.session,
			context,
		);
		await server.host.root(
			async (ctx) => {
				const at = await ctx.get(Workspace, { workspace: project });
				await withTicks(at, "share")!.setRole({ party: { kind: "agent", session }, role: "editor" }, ctx);
			},
			context,
			{ principal: by },
		);
		await type("[contenteditable=true]", "Fix the sync of renamed files");
		await press("Start thread");
		await press("Open thread “Fix the sync of renamed files”: Working");
		await until("the card", `${named("Open session “Fix renamed files”")} !== undefined`);
		await shot("handed-over");
		await writeFile(join(folder, "done"), "");
		await until("the result", `document.body.innerText.includes("Result from “Fix renamed files”")`);
		await until("the answer", `document.body.innerText.includes("no longer skips renamed files")`);
		await browser.evaluate(
			`[...document.querySelectorAll("summary")].find((e) => e.innerText.includes("Result from")).click()`,
		);
		await until("its words", `document.body.innerText.includes("All 42 tests pass")`);
		await shot("result");
		await press("Open session “Fix renamed files”");
		await until("the session", `document.body.innerText.includes("Files renamed on one side are skipped")`);
		await shot("session");
	} catch (error) {
		await shot("failed");
		throw error;
	} finally {
		await page.close(context);
		for (const path of [copy, repository, folder]) await rm(path, { recursive: true, force: true });
	}
});
