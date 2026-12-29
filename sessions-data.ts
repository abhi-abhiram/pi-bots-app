// A bot's threads that are sessions, as the page reads them, live: which there are from the plugin, how each stands from
// the bot's project, as the sidebar's own tree has it.
import type { ChildRow, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import { type Held, useHeld, useTargetNames, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { markOf } from "@earendil-works/pi-roam/v1/web/sessions";
import { useBots, useHome } from "./bots-data.ts";
import { type BotThread, BotThreads } from "./sessions-contract.ts";
import type { ThreadState } from "./threads-data.ts";

const THREADS = ["threads"] as const;
const NONE = [] as const;
const CHILDREN = ["children"] as const;

export type SessionThread = {
	readonly title: string;
	readonly session: SessionId | null;
	/** `elsewhere`: it is in another project now, which says how it stands. */
	readonly state: ThreadState | "archived" | "elsewhere";
	/** When something last happened in it. */
	readonly at: number;
	/** The key of a start of the reader's own that is not done. */
	readonly unfinished: string | null;
	/** Its reader has no mark on it, so Pi Roam would call no answer in it new. */
	readonly unmarked: boolean;
};

export type ThreadsHeld = Held<typeof BotThreads, typeof THREADS>;

/** What acts on the threads, for one that reads none of them. */
export function useThreadsCalls(): Held<typeof BotThreads> | undefined {
	const hold = useHeld(BotThreads, {}, NONE);
	return hold.kind === "ready" ? hold.held : undefined;
}

export function useThreadsHeld(): ThreadsHeld | undefined {
	const hold = useHeld(BotThreads, {}, THREADS);
	return hold.kind === "ready" ? hold.held : undefined;
}

const isIn = (rows: readonly ChildRow[], session: SessionId | null): boolean =>
	rows.some(({ workspace, presence }) => workspace === session && presence.kind === "present");

/** `elsewhere`: the names of live sessions that are not in the project. */
function threadOf(
	thread: BotThread,
	rows: readonly ChildRow[],
	elsewhere: ReadonlyMap<string, { readonly name: string }>,
): SessionThread {
	const { title, session, done, mine } = thread;
	const row = rows.find(({ workspace }) => workspace === session);
	const base = { title, session, unfinished: done ? null : mine, unmarked: false };
	if (!done) return { ...base, state: "starting", at: thread.at };
	if (row?.presence.kind !== "present") {
		// It is this owner's, so one that is nowhere was archived or deleted.
		const away = session === null ? undefined : elsewhere.get(session);
		return {
			...base,
			title: away?.name ?? title,
			state: away === undefined ? "archived" : "elsewhere",
			at: thread.at,
		};
	}
	const { presence, name } = row;
	const mark = markOf(presence);
	const state =
		presence.attention === "needs-you" ? "asks" : mark === "unread" ? "new" : mark === "idle" ? "done" : mark;
	return {
		...base,
		// As the person calls it now.
		title: name,
		state,
		at: presence.touchedAt,
		unmarked: presence.marks[ReadAt.name] === undefined,
	};
}

/** The threads of bot `bot` that are sessions, the newest first; `undefined` while they load, none without a project. */
export function useSessionThreads(bot: string | undefined): readonly SessionThread[] | undefined {
	const held = useThreadsHeld();
	const project = useHome(bot);
	const level = useWorkspace(project ?? undefined, CHILDREN);
	const all = held?.data.threads;
	const rows = level.kind === "ready" ? level.held.data.children.rows : undefined;
	const away =
		rows === undefined
			? []
			: (all ?? []).flatMap(({ bot: of, done, session }) =>
					of === bot && done && session !== null && !isIn(rows, session) ? [session] : [],
				);
	const elsewhere = useTargetNames({ workspaces: away }).workspaces;
	if (project === null) return [];
	if (all === undefined || rows === undefined) return undefined;
	return all
		.filter((thread) => thread.bot === bot)
		.map((thread) => threadOf(thread, rows, elsewhere))
		.sort((a, b) => b.at - a.at);
}

/** The thread that session `session` is. */
export function useSessionThread(session: SessionId): SessionThread | undefined {
	const bot = useThreadsHeld()?.data.threads.find((thread) => thread.session === session)?.bot;
	return useSessionThreads(bot)?.find((thread) => thread.session === session);
}

/** The project of the bot whose main chat `session` is; `null` for a bot without one, `undefined` while that loads. */
export function useHomeOfChat(session: SessionId): WorkspaceId | null | undefined {
	const hold = useBots();
	const bot = hold.kind === "ready" ? hold.held.data.bots.find((each) => each.session === session)?.id : undefined;
	return useHome(bot);
}
