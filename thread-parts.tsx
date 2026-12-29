// A bot's threads on the page: Start thread in its composer, a thread's card in the main chat, and the marks older chats
// have. A thread itself is shown by the subagents plugin's pane.
import { Button, Card, Composer, Marker, Text } from "@earendil-works/elanor-react";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, RestartAltIcon, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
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
import type { FromChat } from "./threads-contract.ts";
import { type Thread, useThreads } from "./threads-data.ts";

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

function Start({ held, session }: InBotProps) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const actions = Composer.useActions();
	const { empty } = Composer.useStatus();
	const [plain, setPlain] = useState(true);
	/** What was refused: tried again as it stands, it is the same start. */
	const refused = useRef<{ readonly text: string; readonly request: string }>(undefined);
	const start = async () => {
		const value = actions.getValue();
		const text = wordsOf(value as readonly Piece[]);
		setPlain(text !== undefined);
		if (!text) return;
		const request = refused.current?.text === text ? refused.current.request : uuidv7();
		refused.current = { text, request };
		const result = await action.run((ctx) => held.plain.startThread({ session, text, request }, ctx));
		if (result.kind === "done") refused.current = undefined;
		// Refused, or typed on meanwhile: the words stay.
		if (result.kind !== "done" || actions.getValue() !== value) return;
		const end = value.reduce((length, piece) => length + (typeof piece === "string" ? piece.length : 1), 0);
		actions.insert("", { at: { start: 0, end } });
		actions.clearHistory();
		actions.focus();
	};
	return (
		<>
			<ErrorLine text={plain ? action.error : t("threadPlain")} />
			<Button hierarchy="secondary" disabled={empty} pending={action.pending} onClick={start}>
				{t("startThread")}
			</Button>
		</>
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
export function ThreadWorking() {
	const { t } = useMessages(messages);
	return (
		<span role="img" aria-label={t("working")} className={styles.working}>
			<WorkingMark working />
		</span>
	);
}

/** A thread's state in a list; nothing for one that is done. */
export function ThreadState({ state }: { readonly state: Thread["state"] }) {
	const { t } = useMessages(messages);
	if (state === "done") return null;
	if (state === "working") return <ThreadWorking />;
	return <span className={state === "new" ? styles.fresh : styles.quiet}>{t(state === "new" ? "isNew" : state)}</span>;
}

const STATES = {
	working: "working",
	new: "newResult",
	done: "done",
	failed: "failed",
	stopped: "stopped",
} as const satisfies Record<Thread["state"], string>;

type CardProps = EntryRendererProps<{ conversation: ConversationKey; title: string }>;

export function ThreadCard(props: CardProps) {
	return <CardOf {...props} waits={false} />;
}

/** `waits`: with no answer yet and nothing under way, it waits for the person. */
function CardOf({ entry, session, waits }: CardProps & { readonly waits: boolean }) {
	const { t } = useMessages(messages);
	const { conversation, title } = entry.data;
	const open = useOpenConversation();
	const bot = useBotOf(session);
	const threads = useThreads(session);
	const thread = threads?.find((each) => each.conversation === conversation);
	const result = useResult(bot?.held, session, conversation, thread);
	// Not among the threads though they are known: archived.
	const idle = thread?.state === "done" || thread?.state === "new";
	const waiting = waits && idle && result === "";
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

type Moved = { conversation: ConversationKey; title: string; count: number; copied?: number };

/** Where a topic left the chat: its thread's card, and Undo. */
export function MovedCard(props: EntryRendererProps<Moved>) {
	const { t } = useMessages(messages);
	const { entry, committed, session } = props;
	const { conversation, title, count, copied = count } = entry.data;
	const held = useBotOf(session)?.held;
	const action = useAction(held);
	const { overlap } = action;
	const [undone, setUndone] = useState<boolean>();
	useEffect(() => {
		if (held === undefined) return;
		let current = true;
		void overlap(async (ctx) => {
			const is = await held.plain.moveUndone({ session, conversation }, ctx);
			if (current) setUndone((before) => before === true || is);
		});
		return () => {
			current = false;
		};
	}, [held, overlap, session, conversation]);
	const undo = async () => {
		if (held === undefined || committed === undefined) return;
		const result = await action.run((ctx) =>
			held.plain.undoMove({ session, conversation, entry: committed.id }, ctx),
		);
		if (result.kind === "done") setUndone(true);
	};
	return (
		<div className={styles.moved}>
			<CardOf {...props} waits />
			<div className={styles.cardHead}>
				<Text className={styles.quiet}>
					{undone ? t("moveUndone") : count === 0 ? t("copiedOut", copied) : t("movedOut", count)}
				</Text>
				{undone === false && count > 0 && committed !== undefined && (
					<Button hierarchy="tertiary" aria-label={t("undoMove", title)} pending={action.pending} onClick={undo}>
						{t("undo")}
					</Button>
				)}
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

export function BackMark({ entry }: EntryRendererProps<{ conversation: ConversationKey; title: string }>) {
	const { t } = useMessages(messages);
	return (
		<Marker.Root>
			<Marker.Label>{t("movedBack", entry.data.title)}</Marker.Label>
		</Marker.Root>
	);
}

/** At the top of a thread: what it knows from the chat, folded where that is background only. */
export function FromChatNote({ entry }: EntryRendererProps<FromChat>) {
	const { t } = useMessages(messages);
	const { moved, messages: said, leftOut, note } = entry.data;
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
