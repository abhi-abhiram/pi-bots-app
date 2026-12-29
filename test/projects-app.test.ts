// Moving a bot from before into a project of its own, on the page.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { makeFolder } from "../folder.ts";
import { ProjectStore } from "../projects-server.ts";
import { BotStore } from "../server.ts";
import { botsRepository } from "./bots-folder.ts";
import { codingPage, DESKTOP, PHONE } from "./page.ts";
import { pluginCopy } from "./plugin-copy.ts";

it("names what a bot loses, makes nothing when cancelled, and moves it anyway", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await codingPage([copy]);
	const { browser, server, by, pi } = page;
	try {
		await makeFolder("melina", "Melina");
		const maker = { kind: "person", person: by.person } as const;
		const make = <I>(kind: Parameters<typeof makeWorkspace<I>>[1], workspace: typeof pi, name: string, input: I) =>
			page.asServer(async (ctx) => {
				const args = { workspace, name, input: input as never, by: maker };
				return (await makeWorkspace(await ctx.get(Things, {}), kind, args, ctx)).workspace;
			});
		const me = await make(Project, pi, "Me", { folder: repository } as never);
		const login = { workspace: me, by, script: ["Hi."], name: "My own login" };
		const provider = await testModelProvider(server, login, context);
		const model = { provider, model: "faux-1", thinking: "off" };
		const chat = await make(SessionWorkspace, me, "Melina", { model, shared: false } as never);
		await page.asServer(async (ctx) =>
			(await ctx.get(BotStore, {})).set({ id: "melina", session: sessionOf(chat) }, ctx),
		);
		const homes = () => page.asServer(async (ctx) => (await ctx.get(ProjectStore, {})).homes.value);
		const row = `[...document.querySelectorAll("nav a")].find((e) => e.innerText.includes("Melina"))`;

		await page.open(`/?app=pi.coding.app`);
		await page.until("Me", `document.querySelector('nav [data-coding-fold="${me}"]') !== null`);
		await browser.evaluate(`${row} ?? document.querySelector('nav [data-coding-fold="${me}"]').click()`);
		await page.until("its row", `${row} !== undefined`);
		await browser.evaluate(`${row}.click()`);

		await page.press("Give it a project");
		await page.shows("My own login");
		await page.shot("1-loses");
		await page.press("Cancel");
		await page.until("no dialog", `document.querySelector("[role=dialog]") === null`);
		assert.deepEqual(await homes(), []);
		assert.equal(await browser.evaluate(`document.querySelector("nav").innerText.includes("Bots")`), false);

		await browser.size(PHONE);
		// There the rest of the composer's buttons are behind its menu.
		const more = `[...document.querySelectorAll("button")].filter((e) => e.checkVisibility() && /more/i.test(e.ariaLabel ?? "")).at(-1)`;
		await page.until("its menu", `${more} !== undefined`);
		await browser.evaluate(`${more}.click()`);
		await page.press("Give it a project");
		await page.shows("My own login");
		assert.equal(await page.fits(), true);
		await page.shot("1-loses-phone");
		await page.press("Cancel");
		await browser.size(DESKTOP);

		await page.press("Give it a project");
		await page.press("Move anyway");
		await page.until("it done", `document.querySelector("[role=dialog]") === null`);
		await page.until("no button any more", `${page.named("Give it a project")} === undefined`);
		await page.until("Bots in the sidebar", `document.querySelector("nav").innerText.includes("Bots")`);
		assert.equal((await homes()).length, 1);
		await page.shot("1-moved");
	} finally {
		await page.close();
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
