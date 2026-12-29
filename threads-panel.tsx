// Every thread of a bot beside its chat, the newest first: found by title or by what was said, opened, and archived.
import { Button, Search, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ErrorLine, useAction, useHeld, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import {
	type ComposerButtonProps,
	type SidePartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import styles from "./bots.module.css";
import { useBotOf } from "./bots-data.ts";
import { messages } from "./messages.ts";
import { ThreadsPane } from "./panes.ts";
import { ThreadState } from "./thread-parts.tsx";
import { type ThreadHit, ThreadSearch } from "./threads-contract.ts";
import { type Thread, useThreads } from "./threads-data.ts";

const NONE = [] as const;
const ARCHIVED = ["archivedSubagents"] as const;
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

type Row = Pick<Thread, "conversation" | "title" | "at"> & { readonly state: Thread["state"] | "archived" };

export function ThreadsPanel({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const bot = useBotOf(session);
	const threads = useThreads(session);
	const agent = useSessionAgent(session, ARCHIVED);
	const [query, setQuery] = useState("");
	const words = query.trim();
	const found = useFound(session, words);
	const archiver = agent.kind === "ready" ? agent.held : undefined;
	const { run, pending, error } = useAction(archiver);
	if (bot === undefined) return <Text className={styles.pane}>{t("ownersOnly")}</Text>;
	const archived = (archiver?.data.archivedSubagents.rows ?? []).map(
		({ conversation, name, lastActivityAt }): Row => ({
			conversation,
			title: name,
			at: lastActivityAt,
			state: "archived",
		}),
	);
	const hits = new Map(found?.hits.map((hit) => [hit.conversation, hit]));
	const matches = ({ conversation, title }: Row) =>
		words === "" || title.toLowerCase().includes(words.toLowerCase()) || hits.has(conversation);
	const rows = [...(threads ?? []), ...archived].sort((a, b) => b.at - a.at).filter(matches);
	const archive = archiver?.can.archive;
	const set = (row: Row) =>
		run(async (ctx) =>
			archive?.archiveAgent({ conversation: row.conversation, archived: row.state !== "archived" }, ctx),
		);
	return (
		<div className={styles.pane}>
			<Search
				aria-label={t("searchThreads")}
				placeholder={t("searchThreads")}
				value={query}
				onValueChange={setQuery}
			/>
			<ErrorLine text={error ?? found?.error} />
			{found?.titlesOnly && <Text className={styles.quiet}>{t("titlesOnly")}</Text>}
			{threads !== undefined && rows.length === 0 && (
				<Text className={styles.quiet}>{words === "" ? t("noThreads") : t("noMatch", words)}</Text>
			)}
			<div>
				{rows.map((row) => (
					<div key={row.conversation} className={styles.row}>
						<ThreadRow session={session} row={row} hit={hits.get(row.conversation)} />
						{archive !== undefined && (
							<Button
								hierarchy="tertiary"
								aria-label={t(row.state === "archived" ? "restoreThread" : "archiveThread", row.title)}
								disabled={pending}
								onClick={() => set(row)}
							>
								{t(row.state === "archived" ? "restore" : "archiveIt")}
							</Button>
						)}
					</div>
				))}
			</div>
		</div>
	);
}

type ThreadRowProps = { readonly session: SessionId; readonly row: Row; readonly hit: ThreadHit | undefined };

/** Opens the thread, at the message that matched where one did. */
function ThreadRow({ session, row: { conversation, title, state, at }, hit }: ThreadRowProps) {
	const { t, locale } = useMessages(messages);
	const links = useLinks();
	const side = useSessionSide();
	const open = () => {
		if (hit === undefined) return side?.open(SubagentPane, conversation);
		const piece = ["~c", conversation, "~entry", String(hit.entry)];
		links.open({ kind: "workspace", workspace: session }, { kind: "app", app: CodingApp, piece });
	};
	return (
		<button type="button" className={styles.thread} onClick={open}>
			<span className={styles.cardHead}>
				<span className={styles.title}>{title}</span>
				{state === "archived" ? (
					<span className={styles.quiet}>{t("putAway")}</span>
				) : (
					<ThreadState state={state} />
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
