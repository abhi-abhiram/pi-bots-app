// A bot's face in a real browser: in its row and on a phone's title bar, and nothing on an ordinary session. Set `SHOTS`
// to a folder to keep screenshots.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Workspace } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { openPage, owner } from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";

it("gives a bot a face, and no other session", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await openPage(
		{ plugins: [copy], as: owner, viewport: { width: 1280, height: 800, phone: false } },
		context,
	);
	const { browser } = page;
	const shot = async (name: string) => {
		await new Promise((settled) => setTimeout(settled, 500));
		if (process.env.SHOTS) await browser.screenshot(`${process.env.SHOTS}/${name}.png`);
	};
	try {
		const principal = await owner(page.server, context);
		const pi = await page.server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const { bot, plain } = await page.server.host.root(
			async (ctx) => {
				const made = await (await ctx.get(Bots, {})).make({ name: "Melina", place: pi, model: null }, ctx);
				const place = await ctx.get(Workspace, { workspace: pi });
				const { workspace } = await place.makeWorkspace!(
					{ kind: SessionWorkspace.name, name: "Trip budget", input: { model: null, shared: false } },
					ctx,
				);
				return { bot: made.session, plain: workspace };
			},
			context,
			{ principal },
		);
		const row = (session: string) => `document.querySelector('[data-coding-row="${session}"]')`;
		const before = (session: string) => `getComputedStyle(${row(session)}, "::before")`;
		await page.open(`/at/w/${bot}?from=pi.coding.app`);
		await browser.wait(`${row(bot)} !== null && ${row(plain)} !== null`);
		await browser.wait(`${before(bot)}.backgroundImage.includes("gradient")`);
		assert.equal(await browser.evaluate(`${before(bot)}.inlineSize`), "20px");
		assert.equal(await browser.evaluate(`${before(plain)}.content`), "none");
		assert.equal(await browser.evaluate(`${row(bot)}.innerText.trim()`), "Melina");
		await shot("face-desktop");
		await browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
		await shot("face-desktop-dark");
		await browser.call("Emulation.setEmulatedMedia", { features: [] });

		await browser.size({ width: 390, height: 844, phone: true });
		const face = `document.querySelector("[data-bot-face]")`;
		const titled = (name: string) =>
			`[...document.querySelectorAll("h1, h2")].some((e) => e.innerText.trim() === "${name}" && e.checkVisibility())`;
		await page.open(`/at/w/${bot}?from=pi.coding.app`);
		await browser.wait(`${face}?.checkVisibility() === true && ${titled("Melina")}`);
		assert.equal(await browser.evaluate(`getComputedStyle(${face}).backgroundImage.includes("gradient")`), true);
		assert.equal(await browser.evaluate(`${face}.getBoundingClientRect().width`), 24);
		await shot("face-phone");
		await page.open(`/at/w/${plain}?from=pi.coding.app`);
		await browser.wait(titled("Trip budget"));
		assert.equal(await browser.evaluate(`${face} === null`), true);
		await shot("plain-phone");
	} finally {
		await page.close(context);
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
