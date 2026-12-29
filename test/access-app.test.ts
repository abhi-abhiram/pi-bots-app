// A thread's access on the page: named in its composer, taken back in a dialog, and what a restored thread that waits says.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { Bots } from "../contract.ts";
import { ProjectStore } from "../projects-server.ts";
import { ThreadStore } from "../sessions-server.ts";
import { botsRepository } from "./bots-folder.ts";
import { codingPage, DESKTOP, PHONE } from "./page.ts";
import { pluginCopy } from "./plugin-copy.ts";

it("shows where a thread has access, takes it back, and says why a restored one waits", async () => {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	const page = await codingPage([copy]);
	const { browser, by, pi, until, named, press, type, say, shot, shows } = page;
	const project = async (above: WorkspaceId, name: string) =>
		page.as(by, async (ctx) => {
			const maker = withTicks(await ctx.get(Workspace, { workspace: above }), "make")!;
			const input = { folder: repository, private: true } as never;
			return (await maker.makeWorkspace({ kind: Project.name, name, input }, ctx)).workspace;
		});
	try {
		const provider = await testModelProvider(
			page.server,
			{ workspace: pi, by, script: ["One.", "Two.", "Three."] },
			context,
		);
		const model = { provider, model: "faux-1" as never, thinking: "off" as const };
		const [sync, books] = [await project(pi, "Workspace Sync"), await project(pi, "Books")];
		const { session } = await page.as(by, async (ctx) =>
			(await ctx.get(Bots, {})).make({ name: "Melina", model }, ctx),
		);
		const role = (workspace: WorkspaceId, given: "editor" | undefined, of: SessionId = session) =>
			page.as(by, async (ctx) => {
				const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
				const party = { kind: "agent", session: of } as const;
				await (given === undefined ? share.unsetRole({ party }, ctx) : share.setRole({ party, role: given }, ctx));
			});
		await role(sync, "editor");
		await role(books, "editor");

		await page.open(`/w/${pi}/?app=pi.coding.app`);
		await until("the bot", `[...document.querySelectorAll("nav a")].some((e) => e.innerText.includes("Melina"))`);
		await browser.evaluate(
			`[...document.querySelectorAll("nav a")].find((e) => e.innerText.includes("Melina")).click()`,
		);
		await until("its chat", `${named("Start thread")} !== undefined`);
		await type("Fix the sync");
		await press("Start thread");
		await press("Open “Fix the sync”");
		await until(
			"its access",
			`[...document.querySelectorAll("button")].some((e) => /^Access: (Workspace Sync, Books|Books, Workspace Sync)$/.test(e.innerText))`,
		);
		await shot("3-thread");
		await browser.evaluate(
			`[...document.querySelectorAll("button")].find((e) => e.innerText.startsWith("Access:")).click()`,
		);
		await shows("Whoever may write here acts with it.");
		await shot("3-access");
		await press("Take back access to Books");
		await until(
			"it gone",
			`${named("Take back access to Books")} === undefined && ${named("Take back access to Workspace Sync")} !== undefined`,
		);
		await press("Close");
		await until("only the other", `${named("Access: Workspace Sync")} !== undefined`);

		// Archived, its bot loses the role, and Pi Roam's own Restore brings the thread's back.
		const thread = await page.asServer(async (ctx) => (await ctx.get(ThreadStore, {})).threads.value[0]!.session!);
		const home = await page.asServer(async (ctx) => (await ctx.get(ProjectStore, {})).homes.value[0]!.project);
		const archive = (archived: boolean, workspace: SessionId = thread) =>
			page.as(by, async (ctx) => {
				const move = withTicks(await ctx.get(Workspace, { workspace: home }), "move")!;
				await move.archiveWorkspace({ workspace, archived }, ctx);
			});
		const address = await browser.evaluate<string>("location.pathname.split('/-/')[0]");
		await archive(true);
		await role(sync, undefined);
		await archive(false);
		await page.open(`${address}?app=pi.coding.app`);
		await until("its composer", `document.querySelector("[contenteditable=true]") !== null`);
		await say("Go on");
		await until("it says so", `${named("Waiting: check access")} !== undefined`);
		await shot("3-waits");
		await browser.size(PHONE);
		await press("Waiting: check access");
		await shows("It waits: it has more access than its bot has now.");
		assert.equal(await page.fits(), true);
		await shot("3-waits-phone");
		await press("Take back what is too much");
		await shows("It has no access outside its bot's project.");
		await press("Close");
		await until("it goes on", `document.body.innerText.includes("Two.")`);

		// With the main chat archived there is nothing to compare a role with.
		await role(sync, "editor", thread);
		await archive(true, session);
		await browser.size(DESKTOP);
		await say("And now?");
		await until("it waits again", `${named("Waiting: check access")} !== undefined`);
		await browser.size(PHONE);
		await press("Waiting: check access");
		await shows("It waits: its bot's main chat is archived");
		await shot("3-waits-no-chat-phone");
		await press("Take back access to Workspace Sync");
		await press("Close");
		await until("it goes on again", `${named("Waiting: check access")} === undefined`);
		await browser.size(DESKTOP);
	} finally {
		await page.close();
		await rm(copy, { recursive: true, force: true });
		await rm(repository, { recursive: true, force: true });
	}
});
