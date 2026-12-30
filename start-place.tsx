// The coding app's start screen, "What do you want to do?": opened for no place in particular, it starts where the bots
// are. Its composer can't be wrapped (a replacement gets no built-in one), so the address is corrected instead.
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useLocate, usePageView, useRolePlaces, useTargetNames, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { usePageStep } from "@earendil-works/pi-roam/v1/web/kit";
import { useLayoutEffect } from "react";
import { useBots } from "./bots-data.ts";

/**
 * The coding app's own piece for its start screen at a place, and the screen's mark: neither has a public name. Were
 * they gone, the screen would start at the whole Pi, as without this plugin.
 */
const START = "~new";
const HIDDEN = "[data-coding-start] { visibility: hidden; }";

const INFO = ["info"] as const;
const MAKES_SESSION = { makes: SessionWorkspace } as const;

type AppPage = Extract<ReturnType<typeof usePageView>, { kind: "app" }>;

/**
 * Moves the start screen of the whole Pi, which means that no place was chosen, to the bots' place, for the page's life.
 */
export function StartPlaceHold() {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const page = usePageView();
	const place = useBotsPlace();
	if (page.kind !== "app" || page.app.id !== CodingApp || place === null) return null;
	// A path starts at the whole Pi, and is there before its hold; home has none.
	const whole = page.path[0]?.workspace ?? (pi.kind === "ready" ? pi.held.data.info.workspace : undefined);
	const [segment, chosen] = page.piece;
	const start =
		segment === START ? chosen : segment === undefined && page.focus === null ? (page.root ?? whole) : null;
	return whole !== undefined && start === whole ? <Move page={page} place={place} /> : null;
}

/**
 * Moves `page` to the start screen at `place` once it is known, in place, so Back never stops at the one before; and
 * hides that one until then, so nobody types into a screen about to go.
 */
function Move({ page, place }: { readonly page: AppPage; readonly place: WorkspaceId | undefined }) {
	// Only the app's piece changes: another path would load first, with the old screen still drawn.
	const step = usePageStep(page, true);
	useLayoutEffect(() => {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(HIDDEN);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		return () => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter((each) => each !== sheet);
		};
	}, []);
	useLayoutEffect(() => {
		if (place !== undefined) step([START, place], "replace");
	}, [place, step]);
	return null;
}

/**
 * The place the chat of the first bot made is in, an archived chat left out. `null` without one, or where the reader
 * can't make a session there; `undefined` while it loads.
 */
function useBotsPlace(): WorkspaceId | null | undefined {
	const bots = useBots();
	const sessions = bots.kind === "ready" ? bots.held.data.bots.map(({ session }) => session) : [];
	const names = useTargetNames({ workspaces: sessions });
	const chat = sessions.find((session) => names.workspaces.get(session)?.present);
	const located = useLocate(chat && { kind: "workspace", workspace: chat });
	const places = useRolePlaces(PI_WORKSPACE, MAKES_SESSION);
	if (bots.kind === "loading" || names.loading) return undefined;
	if (chat === undefined) return null;
	if (located.kind === "loading" || places.kind === "loading") return undefined;
	if (located.kind !== "ready" || places.kind !== "ready") return null;
	const parent = located.path.at(-2)?.workspace;
	// In the whole Pi itself there is nowhere to move to.
	return places.rows.find(({ workspace, path }) => workspace === parent && path.length > 1)?.workspace ?? null;
}
