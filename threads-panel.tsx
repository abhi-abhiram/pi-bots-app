// Every thread of a bot beside its chat, the newest first: found by title or by what was said, opened, and archived.
import { Button, Search, Text } from "@earendil-works/elanor-react";
import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type SearchHit, SessionSearch } from "@earendil-works/pi-roam/v1/search";
import { ErrorLine, useAction, useHeld, useLinks, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import {
	type ComposerButtonProps,
	type SidePartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import styles from "./bots.module.css";
import { useBotOf, useHome } from "./bots-data.ts";
import { messages } from "./messages.ts";
import { ThreadsPane } from "./panes.ts";
import { type SessionThread, useSessionThreads, useThreadsCalls } from "./sessions-data.ts";
import { ThreadMark } from "./thread-parts.tsx";
import { type ThreadHit, ThreadSearch } from "./threads-contract.ts";
import { useThreads } from "./threads-data.ts";

const NONE = [] as const;
const ARCHIVED = ["archivedSubagents"] as const;
const CHILDREN = ["children"] as const;
/** How many threads the list shows, and shows more each time. */
const SHOWN = 30;
/** The most matches Pi's search is asked for. */
const MATCHES = 50;
/** How long typing rests before it searches. */
const REST_MS = 200;

/** In the bot's main chat; a thread's own composer has none. */
export function ThreadsButton({ where: { session, conversation } }: ComposerButtonProps) {
	const bot = useBotOf(session);
	if (bot === undefined || session === undefined) return null;
	return <InChat session={session} conversation={conversation} />;
}

function InChat({ session, conversation }: { readonly session: SessionId; readonly conversation: string | undefined }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const main = useMainConversation(session);
	if (side === undefined || main.kind !== "ready" || main.main !== conversation) return null;
	return (
		<Button hierarchy="tertiary" onClick={() => side.open(ThreadsPane)}>
			{t("threads")}
		</Button>
	);
}

type Row = {
	/** The session of a thread, `null` while it is made; else the subagent of the chat, from before the bot had a project. */
	readonly session?: SessionId | null;
	readonly conversation?: ConversationKey;
	readonly title: string;
	readonly state: SessionThread["state"];
	readonly at: number;
};
const keyOf = ({ session, conversation, title }: Row): string => session ?? conversation ?? title;

/** Every thread of the bot, the newest first: those that are sessions, and its subagents from before. */
function useRows(session: SessionId, bot: string | undefined) {
	const sessions = useSessionThreads(bot);
	const threads = useThreads(session);
	const agent = useSessionAgent(session, ARCHIVED);
	const old = agent.kind === "ready" ? agent.held : undefined;
	const project = useHome(bot);
	const level = useWorkspace(project ?? undefined, CHILDREN);
	const place = level.kind === "ready" ? level.held : undefined;
	const archived = (old?.data.archivedSubagents.rows ?? []).map(
		({ conversation, name, lastActivityAt }): Row => ({
			conversation,
			title: name,
			at: lastActivityAt,
			state: "archived",
		}),
	);
	const rows: Row[] = [...(sessions ?? []), ...(threads ?? []), ...archived].sort((a, b) => b.at - a.at);
	const move = place?.can.move;
	const archive = old?.can.archive;
	return {
		ready: sessions !== undefined && threads !== undefined,
		rows,
		/** What acts on them: the chat's agents for a subagent, the project for a session. */
		held: { old, place },
		/** Archives `row`, or brings it back; `undefined` where this person may not. */
		archiving: (row: Row) => {
			const { session: thread, conversation } = row;
			const to = row.state !== "archived";
			if (conversation !== undefined)
				return archive && ((ctx: Context) => archive.archiveAgent({ conversation, archived: to }, ctx));
			// In another project it is that one's to archive.
			if (!thread || row.state === "starting" || row.state === "elsewhere") return undefined;
			return move && ((ctx: Context) => move.archiveWorkspace({ workspace: thread, archived: to }, ctx));
		},
	};
}

export function ThreadsPanel({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const bot = useBotOf(session);
	const { ready, rows: all, held, archiving } = useRows(session, bot?.bot.id);
	const [query, setQuery] = useState("");
	const [shown, setShown] = useState(SHOWN);
	const words = query.trim();
	const inOld = useFound(session, words);
	const inSessions = useMessageSearch(words);
	const old = useAction(held.old);
	const place = useAction(held.place);
	const untidy = useTidy(bot?.bot.id);
	if (bot === undefined) return <Text className={styles.pane}>{t("ownersOnly")}</Text>;
	const hits = new Map<string, Hit>(inOld?.hits.map((hit) => [hit.conversation, hit]));
	for (const { session: thread, conversation, entry, snippet } of inSessions.hits)
		if (!hits.has(thread)) hits.set(thread, { conversation, entry, line: snippet });
	const rows = all.filter(
		(row) => words === "" || row.title.toLowerCase().includes(words.toLowerCase()) || hits.has(keyOf(row)),
	);
	const more = rows.length - shown;
	const titlesOnly = inOld?.titlesOnly === true || inSessions.off;
	return (
		<div className={styles.pane}>
			<Search
				aria-label={t("searchThreads")}
				placeholder={t("searchThreads")}
				value={query}
				onValueChange={(typed: string) => {
					setQuery(typed);
					setShown(SHOWN);
				}}
			/>
			<ErrorLine text={old.error ?? place.error ?? inOld?.error ?? inSessions.error ?? untidy} />
			{titlesOnly && <Text className={styles.quiet}>{t("titlesOnly")}</Text>}
			{ready && rows.length === 0 && (
				<Text className={styles.quiet}>{words === "" ? t("noThreads") : t("noMatch", words)}</Text>
			)}
			<div>
				{rows.slice(0, shown).map((row) => {
					const act = archiving(row);
					const { run, pending } = row.conversation === undefined ? place : old;
					return (
						<div key={keyOf(row)} className={styles.row}>
							<ThreadRow session={session} row={row} hit={hits.get(keyOf(row))} />
							{act !== undefined && (
								<Button
									hierarchy="tertiary"
									aria-label={t(row.state === "archived" ? "restoreThread" : "archiveThread", row.title)}
									disabled={pending}
									onClick={() => run(act)}
								>
									{t(row.state === "archived" ? "restore" : "archiveIt")}
								</Button>
							)}
						</div>
					);
				})}
			</div>
			{more > 0 && (
				<Button hierarchy="tertiary" onClick={() => setShown(shown + SHOWN)}>
					{t("moreThreads", more)}
				</Button>
			)}
		</div>
	);
}

/** Forgets the threads that were deleted for good, which look like archived ones otherwise. */
function useTidy(bot: string | undefined): string | undefined {
	const held = useThreadsCalls();
	const { overlap, error } = useAction(held);
	useEffect(() => {
		if (held !== undefined && bot !== undefined) void overlap((ctx) => held.plain.tidy({ bot }, ctx));
	}, [held, overlap, bot]);
	return error;
}

type Hit = Pick<ThreadHit, "conversation" | "entry" | "line">;
type ThreadRowProps = { readonly session: SessionId; readonly row: Row; readonly hit: Hit | undefined };

/** Opens the thread, at the message that matched where one did. */
function ThreadRow({ session: chat, row: { session, conversation, title, state, at }, hit }: ThreadRowProps) {
	const { t, locale } = useMessages(messages);
	const links = useLinks();
	const side = useSessionSide();
	const target = { kind: "workspace", workspace: session ?? chat } as const;
	const open = () => {
		if (hit !== undefined) {
			const piece = ["~c", hit.conversation, "~entry", String(hit.entry)];
			links.open(target, { kind: "app", app: CodingApp, piece });
		} else if (conversation !== undefined) side?.open(SubagentPane, conversation);
		else links.open(target);
	};
	return (
		<button
			type="button"
			className={styles.thread}
			disabled={session === null || (session !== undefined && state === "archived")}
			onClick={open}
		>
			<span className={styles.cardHead}>
				<span className={styles.title}>{title}</span>
				{state === "archived" || state === "elsewhere" ? (
					<span className={styles.quiet}>{t(state === "archived" ? "putAway" : "elsewhere")}</span>
				) : (
					<ThreadMark state={state} />
				)}
			</span>
			{hit !== undefined && <span className={styles.quiet}>{hit.line}</span>}
			{at > 0 && (
				<span className={styles.quiet}>
					{new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}
				</span>
			)}
		</button>
	);
}

/**
 * Pi's own search of what was said, over all this person may read: the best matches of all, of which the bot's threads
 * are then taken. An archived session is not in it.
 */
function useMessageSearch(words: string) {
	const hold = useHeld(SessionSearch, words === "" ? undefined : {}, NONE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap, error } = useAction(held);
	const [found, setFound] = useState<{ readonly words: string; readonly hits: readonly SearchHit[] }>();
	useEffect(() => {
		if (held === undefined || words === "") return;
		let current = true;
		const search = () =>
			overlap(async (ctx) => {
				const hits = await held.plain.search({ query: words, limit: MATCHES }, ctx);
				if (current) setFound({ words, hits });
			});
		const timer = setTimeout(search, REST_MS);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [held, overlap, words]);
	const hits = words !== "" && found !== undefined && words.startsWith(found.words) ? found.hits : [];
	return { hits, error, off: words !== "" && (hold.kind === "unavailable" || hold.kind === "failed") };
}

type Found = { readonly hits: readonly ThreadHit[]; readonly titlesOnly: boolean; readonly error?: string | undefined };

/** The threads `words` were said in, once typing rests; `undefined` while nothing is searched. */
function useFound(session: SessionId, words: string): Found | undefined {
	const hold = useHeld(ThreadSearch, { session }, NONE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const { overlap, error } = useAction(held);
	const [found, setFound] = useState<Found & { readonly words: string }>();
	useEffect(() => {
		if (read === undefined || words === "") return;
		let current = true;
		const timer = setTimeout(
			() =>
				overlap(async (ctx) => {
					const answer = await read.search({ query: words }, ctx);
					if (current) setFound({ words, ...answer });
				}),
			REST_MS,
		);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [read, overlap, words]);
	if (words === "") return undefined;
	// The last answer stands while the next one is on its way, but never for other words entirely.
	return found !== undefined && words.startsWith(found.words)
		? { ...found, error }
		: { hits: [], titlesOnly: false, error };
}
