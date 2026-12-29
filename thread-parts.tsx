// A bot's threads on the page: Start thread in its composer, a thread's card in the main chat, and the marks older chats
// have. A thread itself is shown by the subagents plugin's pane.
import { Button, Card, Composer, Marker, Text } from "@earendil-works/elanor-react";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, RestartAltIcon, useAction, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComposerButtonProps,
	type EntryRendererProps,
	useOpenConversation,
	WorkingMark,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import styles from "./bots.module.css";
import { type BotsHeld, useBotOf } from "./bots-data.ts";
import { messages } from "./messages.ts";
import { useHomeOfChat, useThreadsCalls } from "./sessions-data.ts";
import type { FromChat } from "./threads-contract.ts";
import { type Thread, type ThreadState, useThreads } from "./threads-data.ts";

/** What the composer holds: words, and chips of which a paste and a quote are text too. */
type Piece = string | { readonly id: string; readonly label: string; readonly kind?: string; readonly text?: string };

/** The words in `pieces`; none where a file or a mention is among them, which a thread can't start with. */
function wordsOf(pieces: readonly Piece[]): string | undefined {
	const words: string[] = [];
	for (const piece of pieces) {
		if (typeof piece === "string") words.push(piece);
		else if (piece.text === undefined) return undefined;
		else if (piece.kind === "quote") words.push(`\n\n${piece.text.replace(/^/gm, "> ")}\n\n`);
		else words.push(piece.text);
	}
	return words.join("").trim();
}

/** Beside Send in a bot's main chat. In a thread's composer, which shows while the thread does, it marks it seen. */
export function StartThreadButton({ where: { session, conversation } }: ComposerButtonProps) {
	const bot = useBotOf(session);
	if (bot === undefined || session === undefined || conversation === undefined) return null;
	return <InBot held={bot.held} session={session} conversation={conversation} />;
}

type InBotProps = {
	readonly held: BotsHeld;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
};

function InBot(props: InBotProps) {
	const main = useMainConversation(props.session);
	if (main.kind !== "ready") return null;
	return main.main === props.conversation ? <Start {...props} /> : <MarkSeen {...props} />;
}

/** Starts a thread: for a bot with a project a session there, else a subagent of the chat. */
function useStart({ held, session }: InBotProps) {
	const home = useHomeOfChat(session);
	const threads = useThreadsCalls();
	const old = useAction(held);
	const action = useAction(threads);
	return {
		ready: home === null || (home !== undefined && threads !== undefined),
		pending: old.pending || action.pending,
		error: old.error ?? action.error,
		/** The thread's session; `null` for a subagent, `undefined` where it was refused. */
		start: async (text: string, request: string) => {
			if (home === null) {
				const done = await old.run((ctx) => held.plain.startThread({ session, text, request }, ctx));
				return done.kind === "done" ? { title: done.value.title, session: null } : undefined;
			}
			if (threads === undefined) return undefined;
			const done = await action.run((ctx) => threads.plain.start({ session, text, request }, ctx));
			return done.kind === "done" ? done.value : undefined;
		},
	};
}

function Start(props: InBotProps) {
	const { t } = useMessages(messages);
	const { ready, pending, error, start: begin } = useStart(props);
	const actions = Composer.useActions();
	const { empty } = Composer.useStatus();
	const [plain, setPlain] = useState(true);
	const [started, setStarted] = useState<{ readonly title: string; readonly session: SessionId }>();
	/** What was refused: tried again as it stands, it is the same start. */
	const refused = useRef<{ readonly text: string; readonly request: string }>(undefined);
	const start = async () => {
		const value = actions.getValue();
		const text = wordsOf(value as readonly Piece[]);
		setPlain(text !== undefined);
		if (!text) return;
		const request = refused.current?.text === text ? refused.current.request : uuidv7();
		refused.current = { text, request };
		setStarted(undefined);
		const made = await begin(text, request);
		if (made === undefined) return;
		refused.current = undefined;
		if (made.session !== null) setStarted({ title: made.title, session: made.session });
		// Typed on meanwhile: the words stay.
		if (actions.getValue() !== value) return;
		const end = value.reduce((length, piece) => length + (typeof piece === "string" ? piece.length : 1), 0);
		actions.insert("", { at: { start: 0, end } });
		actions.clearHistory();
		actions.focus();
	};
	return (
		<>
			<ErrorLine text={plain ? error : t("threadPlain")} />
			{pending && <Text className={styles.started}>{t("starting")}</Text>}
			{!pending && empty && started !== undefined && <StartedLink {...started} />}
			<Button hierarchy="secondary" disabled={empty || !ready} pending={pending} onClick={start}>
				{t("startThread")}
			</Button>
		</>
	);
}

/** Its card comes once the bot has finished its answer; until then, and on a phone, this is the way to the thread. */
function StartedLink({ title, session }: { readonly title: string; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	return (
		<a className={styles.started} href={links.href({ kind: "workspace", workspace: session })}>
			{t("openStarted", title)}
		</a>
	);
}

function MarkSeen({ held, session, conversation }: InBotProps) {
	const { overlap } = useAction(held);
	const thread = useThreads(session)?.find((each) => each.conversation === conversation);
	const at = thread?.state === "new" ? thread.at : undefined;
	useEffect(() => {
		if (at === undefined) return;
		const see = () => {
			if (document.visibilityState === "visible")
				void overlap((ctx) => held.plain.see({ session, conversation, at }, ctx));
		};
		see();
		document.addEventListener("visibilitychange", see);
		return () => document.removeEventListener("visibilitychange", see);
	}, [at, held, overlap, session, conversation]);
	return null;
}

/** Pi Roam's own sign of a working agent, which is decorative: named here. */
function ThreadWorking() {
	const { t } = useMessages(messages);
	return (
		<span role="img" aria-label={t("working")} className={styles.working}>
			<WorkingMark working />
		</span>
	);
}

/** A thread's state in a list; nothing for one that is done. */
export function ThreadMark({ state }: { readonly state: ThreadState }) {
	const { t } = useMessages(messages);
	if (state === "done") return null;
	if (state === "working") return <ThreadWorking />;
	const asks = state === "new" || state === "asks";
	return <span className={asks ? styles.fresh : styles.quiet}>{t(state === "new" ? "isNew" : state)}</span>;
}

const STATES = {
	starting: "starting",
	asks: "asks",
	working: "working",
	new: "newResult",
	done: "done",
	failed: "failed",
	stopped: "stopped",
} as const satisfies Record<Thread["state"], string>;

type ThreadCardProps = EntryRendererProps<{ conversation: ConversationKey; title: string }> & {
	/** With no answer yet and nothing under way, it waits for the person: a topic moved to it. */
	readonly waits?: boolean;
};

export function ThreadCard({ entry, session, waits = false }: ThreadCardProps) {
	const { t } = useMessages(messages);
	const { conversation, title } = entry.data;
	const open = useOpenConversation();
	const bot = useBotOf(session);
	const threads = useThreads(session);
	const thread = threads?.find((each) => each.conversation === conversation);
	const result = useResult(bot?.held, session, conversation, thread);
	// Not among the threads though they are known: archived.
	const waiting = waits && (thread?.state === "done" || thread?.state === "new") && result === "";
	const state =
		threads === undefined ? "" : t(thread === undefined ? "putAway" : waiting ? "waiting" : STATES[thread.state]);
	return (
		<Card
			className={styles.card}
			render={
				<button
					type="button"
					aria-label={t("openThread", title, state)}
					disabled={open === undefined}
					onClick={() => open?.(conversation)}
				/>
			}
		>
			<span className={styles.cardHead}>
				<Text className={styles.title}>{title}</Text>
				{thread?.state === "working" ? (
					<ThreadWorking />
				) : (
					<Text className={thread?.state === "new" ? styles.fresh : styles.quiet}>{state}</Text>
				)}
			</span>
			<Text className={styles.quiet}>{thread?.state === "working" ? t("workingWhy") : result}</Text>
		</Card>
	);
}

/** The thread's newest answer in a line, read again after each. */
function useResult(
	held: BotsHeld | undefined,
	session: SessionId,
	conversation: ConversationKey,
	thread: Thread | undefined,
): string {
	const { overlap } = useAction(held);
	const [result, setResult] = useState("");
	const working = thread?.state === "working";
	const at = thread?.at;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `at`: read again after each answer.
	useEffect(() => {
		if (held === undefined || working) return;
		let current = true;
		void overlap(async (ctx) => {
			const line = await held.plain.threadResult({ session, conversation }, ctx);
			if (current) setResult(line);
		});
		return () => {
			current = false;
		};
	}, [held, overlap, session, conversation, working, at]);
	return result;
}

/** At the top of a thread: what it knows from the chat, folded. */
export const FromChatNote = ({ entry }: EntryRendererProps<FromChat>) => <Background from={entry.data} />;

/** What a thread starts with: background, folded, or a moved topic, open, with the bot's note on it. */
export function Background({ from }: { readonly from: FromChat }) {
	const { t } = useMessages(messages);
	const { moved, messages: said, leftOut, note } = from;
	return (
		<details className={styles.fromChat} open={moved}>
			<summary>{t(moved ? "movedHere" : "background", said.length)}</summary>
			{leftOut > 0 && <Text className={styles.quiet}>{t("leftOut", leftOut)}</Text>}
			{said.map(({ who, name, at, text }) => (
				<div key={`${at} ${who} ${text.length}`}>
					<Text className={styles.quiet}>{who === "person" ? t("you") : who === "bot" ? t("theBot") : name}</Text>
					<p className={styles.text}>{text}</p>
				</div>
			))}
			{note !== "" && (
				<div>
					<Text className={styles.quiet}>{t("itsNote")}</Text>
					<p className={styles.text}>{note}</p>
				</div>
			)}
		</details>
	);
}

/** Nothing: the thread's card shows its answer. */
export function ResultMark() {
	return <span className={styles.nothing} />;
}

export function TopicMark({ entry }: EntryRendererProps<{ from: string | null }>) {
	const { t } = useMessages(messages);
	const { from } = entry.data;
	return (
		<Marker.Root>
			<Marker.Label>
				<RestartAltIcon />
				{from === null ? t("newTopic") : t("topicFrom", from)}
			</Marker.Label>
		</Marker.Root>
	);
}

export function TakenBackMark() {
	const { t } = useMessages(messages);
	return (
		<Marker.Root placement="start">
			<Marker.Label>{t("takenBack")}</Marker.Label>
		</Marker.Root>
	);
}
