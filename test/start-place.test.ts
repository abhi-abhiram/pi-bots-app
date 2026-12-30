// The coding app's start screen in a real browser: it starts where the bots are, unless a place was chosen. Set `SHOTS` to
// a folder to keep screenshots.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { type OpenPageOptions, openPage, owner, person } from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";

/** Every place a visible start screen named, frame by frame, from the page's first one on. */
const RECORD = `(() => {
	const seen = window.places = [];
	const look = () => {
		const where = document.querySelector("[data-coding-start] [data-coding-where]");
		if (where?.checkVisibility({ visibilityProperty: true }) && seen.at(-1) !== where.dataset.codingWhere)
			seen.push(where.dataset.codingWhere);
		requestAnimationFrame(look);
	};
	look();
})()`;

async function started(as: OpenPageOptions["as"]) {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await openPage({ plugins: [copy], as, viewport: { width: 1280, height: 800, phone: false } }, context);
	const { browser, server } = page;
	const principal = await owner(server, context);
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const project = (name: string) =>
		server.host.root(
			async (ctx) => {
				const place = await ctx.get(Workspace, { workspace: pi });
				const input = { folder: repository };
				return (await place.makeWorkspace!({ kind: Project.name, name, input }, ctx)).workspace;
			},
			context,
			{ principal },
		);
	const bot = (name: string, place: WorkspaceId) =>
		server.host.root(
			async (ctx) => (await (await ctx.get(Bots, {})).make({ name, place, model: null }, ctx)).session,
			context,
			{ principal },
		);
	await browser.call("Page.addScriptToEvaluateOnNewDocument", { source: RECORD });
	const where = (place: string) =>
		browser.wait(
			`(() => { const e = document.querySelector("[data-coding-start] [data-coding-where]"); return e?.dataset.codingWhere === "${place}" && e.checkVisibility({ visibilityProperty: true }); })()`,
		);
	return {
		page,
		browser,
		pi,
		project,
		bot,
		where,
		/** The places shown since the last call. */
		shown: () => browser.evaluate<string[]>("window.places.splice(0)"),
		shot: async (name: string) => {
			await new Promise((settled) => setTimeout(settled, 500));
			if (process.env.SHOTS) await browser.screenshot(`${process.env.SHOTS}/${name}.png`);
		},
		end: async () => {
			await page.close(context);
			await rm(copy, { recursive: true, force: true });
			await rm(repository, { recursive: true, force: true });
		},
	};
}

it("starts a new session where the bots are, unless a place was chosen", async () => {
	const { page, browser, pi, project, bot, where, shown, shot, end } = await started(owner);
	const press = (selector: string) => browser.click(selector);
	try {
		const work = await project("Work");
		await page.open("/?app=pi.coding.app");
		await where(pi);
		const bots = await project("Bots");
		await bot("Melina", bots);
		await bot("Project manager", work);

		// Opening Pi, at home and at the whole Pi's own address, with no other place shown on the way.
		for (const path of ["/?app=pi.coding.app", `/w/${pi}?app=pi.coding.app`, `/at/w/${pi}?from=pi.coding.app`]) {
			await page.open(path);
			await where(bots);
			assert.deepEqual(await shown(), [bots], path);
		}
		await shot("start-desktop");

		// New, from a project's page; Back goes to that page.
		await page.open(`/at/w/${work}?from=pi.coding.app`);
		await browser.wait(`document.querySelector('[data-coding-project="${work}"]') !== null`);
		await shown();
		await press("[data-coding-new]");
		await where(bots);
		assert.deepEqual(await shown(), [bots]);
		await browser.back();
		await browser.wait(`document.querySelector('[data-coding-project="${work}"]') !== null`);

		// The × goes to no project, and stays there; New comes back.
		await press("[data-coding-new]");
		await where(bots);
		await press("[data-coding-start-reset]");
		await where(pi);
		await shot("start-reset");
		await press("[data-coding-new]");
		await where(bots);

		// A place that was chosen.
		await page.open(`/-/~new/${work}?app=pi.coding.app`);
		await where(work);
		assert.deepEqual(await shown(), [work]);

		await browser.size({ width: 390, height: 844, phone: true });
		await page.open("/?app=pi.coding.app");
		await where(bots);
		assert.deepEqual(await shown(), [bots]);
		await shot("start-phone");
	} finally {
		await end();
	}
});

it("leaves the start screen alone for someone who isn't let in on the bots", async () => {
	const { page, pi, project, bot, where, shown, end } = await started(async (server, ctx) => {
		const whole = await server.host.root(async (root) => (await root.get(Things, {})).pi({}, root), ctx);
		return person(server, { name: "Kim", in: [whole] }, ctx);
	});
	try {
		await bot("Melina", await project("Bots"));
		await page.open("/?app=pi.coding.app");
		await where(pi);
		assert.deepEqual(await shown(), [pi]);
	} finally {
		await end();
	}
});
