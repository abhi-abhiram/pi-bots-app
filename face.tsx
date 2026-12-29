// A bot's face: before its name in the sidebar, and in the title bar while the sidebar is out of view (a phone).
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { TitleBarTitle } from "@earendil-works/pi-roam/v1/web/chrome";
import type { CodingScreenTitleProps } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect } from "react";
import { useBotOf, useBots } from "./bots-data.ts";
import type { Bot } from "./contract.ts";

const COLOURS = ["coral-red", "calamine-blue", "cream-yellow", "turquoise-green", "amethyst-violet"];

/** Eyes and mouth on a grid of ten by ten: across, down, width, height. */
const FEATURES = [
	[2, 3, 2, 2],
	[6, 3, 2, 2],
	[2, 6, 1, 1],
	[7, 6, 1, 1],
	[3, 7, 4, 1],
] as const;

const INK = "var(--primitive-color-black)";
/** A position in per cent counts the room the size leaves. */
const FEATURE_LAYERS = FEATURES.map(
	([x, y, width, height]) =>
		`linear-gradient(${INK}, ${INK}) ${(100 * x) / (10 - width)}% ${(100 * y) / (10 - height)}% / ${width * 10}% ${height * 10}% no-repeat`,
).join(", ");

/** The same for a bot wherever it shows, from its id. */
function colourOf(id: string): string {
	const sum = [...id].reduce((total, letter) => total + letter.charCodeAt(0), 0);
	return `var(--primitive-color-${COLOURS[sum % COLOURS.length]})`;
}

/**
 * The coding app draws every session's row alike and lets no plugin change one, so a bot's is found by its mark
 * (`data-coding-row`), which has no public name: were it gone, the row would show without a face.
 */
function rulesOf({ id, session }: Bot): string {
	const face = `background: ${FEATURE_LAYERS} ${colourOf(id)};
		content: ""; display: block; flex: none; forced-color-adjust: none;
		border-radius: var(--semantic-dimension-radius-small);`;
	return `
		[data-bot-face="${session}"] { ${face} block-size: var(--semantic-dimension-size-small); inline-size: var(--semantic-dimension-size-small); }
		[data-coding-row="${session}"]::before { ${face} block-size: var(--semantic-dimension-size-icon); inline-size: var(--semantic-dimension-size-icon); }`;
}

/** The faces' styles, for the page's life. A sheet of its own: the page's CSP refuses a `<style>`. */
export function FacesHold() {
	const hold = useBots();
	const rules = hold.kind === "ready" ? hold.held.data.bots.map(rulesOf).join("") : "";
	useEffect(() => {
		if (rules === "") return;
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(rules);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		return () => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter((each) => each !== sheet);
		};
	}, [rules]);
	return null;
}

/** The title bar's title: a bot's with its face, any other as Pi Roam draws it. */
export function ScreenTitle({ shows, BuiltIn }: CodingScreenTitleProps) {
	const bot = useBotOf(shows.kind === "session" ? shows.session : undefined);
	return bot === undefined ? <BuiltIn shows={shows} /> : <BotTitle session={bot.bot.session} />;
}

const INFO = ["info"] as const;

function BotTitle({ session }: { readonly session: SessionId }) {
	const hold = useWorkspace(session, INFO);
	return (
		<TitleBarTitle
			icon={<span data-bot-face={session} />}
			title={hold.kind === "ready" ? hold.held.data.info.name : ""}
		/>
	);
}
