// The coding app in a headless browser, as the owner, and what tests do and look for there. Set `SHOTS` to a folder to keep
// screenshots.
import { setTimeout as sleep } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	SIGN_IN_STORAGE,
} from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { openPage, owner, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";

export const DESKTOP = { width: 1280, height: 800, phone: false };
export const PHONE = { width: 390, height: 844, phone: true };

export async function codingPage(plugins: readonly string[]) {
	const page = await openPage(
		{ plugins: [...plugins, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP, idleMs: 60_000 },
		context,
	);
	const { browser } = page;
	let { server } = page;
	const started = Date.now();
	const step = (what: string) => console.log(`${((Date.now() - started) / 1000).toFixed(0)}s ${what}`);
	const shot = async (name: string) => {
		await sleep(500);
		if (process.env.SHOTS) await browser.screenshot(`${process.env.SHOTS}/${name}.png`);
	};
	const until = async (what: string, expression: string, ms = 25_000) => {
		try {
			await Promise.race([
				browser.wait(expression),
				sleep(ms).then(() => {
					throw new Error(`never: ${what}`);
				}),
			]);
		} catch (error) {
			await shot("failed");
			step(await browser.evaluate<string>("location.href + document.body.innerText.slice(0, 2500)"));
			throw error;
		}
		step(what);
	};
	/** The visible button or link of that name. */
	const named = (name: string) =>
		`[...document.querySelectorAll("button, a")].find((e) =>
			(e.getAttribute("aria-label") ?? e.innerText).trim() === ${JSON.stringify(name)} && e.checkVisibility())`;
	const press = async (name: string) => {
		await until(`offers ${name}`, `${named(name)} !== undefined && ${named(name)}.disabled !== true`);
		await browser.evaluate(`${named(name)}.click()`);
	};
	const shows = (text: string) => until(`shows ${text}`, `document.body.innerText.includes(${JSON.stringify(text)})`);
	const type = async (text: string) => {
		await browser.evaluate(`document.querySelector("[contenteditable=true]").focus()`);
		await browser.call("Input.insertText", { text });
	};
	const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
	const pressEnter = () => browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...enter });
	const say = async (text: string) => {
		await type(text);
		await pressEnter();
	};
	const by = await owner(server, context);
	const as = <T>(principal: PiRoamPrincipal, act: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> =>
		server.host.root(act, context, { principal });
	const asServer = <T>(act: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => server.host.root(act, context);
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	/** Whether the page is no wider than the screen. */
	const fits = () => browser.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth");
	return {
		browser,
		server,
		by,
		pi,
		as,
		asServer,
		step,
		shot,
		until,
		named,
		press,
		shows,
		type,
		say,
		pressEnter,
		fits,
		open: (path: string) => page.open(path),
		/** Restarts the server, as for an update of its plugins, and signs in again. */
		restart: async () => {
			server = await server.restart(context);
			const who = { person: by.person, name: by.name, provider: "test", subject: by.person, label: "Test" };
			const { token } = await asServer(async (ctx) =>
				(await ctx.get(SignIns, {})).issue({ ...who, kind: "browser" }, ctx),
			);
			await browser.open(`http://127.0.0.1:${server.port}/_pi-roam/signed-in`);
			await browser.evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})`);
		},
		/** Opens a path after a restart. */
		openAgain: (path: string) => browser.open(`http://127.0.0.1:${server.port}${path}`),
		close: async () => {
			await page.close(context);
			// The one it started with ended with the restart.
			if (server !== page.server) await server.close(context);
		},
	};
}
export type CodingPage = Awaited<ReturnType<typeof codingPage>>;
