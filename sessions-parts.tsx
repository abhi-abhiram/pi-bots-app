// A bot's threads that are sessions, on the page: a thread's card in the main chat, its line there, its first message, and
// what keeps the threads right while the page is open. The thread itself is an ordinary session.
import { Button, Card, Marker, Text } from "@earendil-works/elanor-react";
import { MyMarks, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import { ErrorLine, useAction, useHeld, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import styles from "./bots.module.css";
import { messages } from "./messages.ts";
import { type SessionThread, useSessionThread, useThreadsCalls } from "./sessions-data.ts";
import { Background, ThreadCard, ThreadMark } from "./thread-parts.tsx";
import type { FromChat } from "./threads-contract.ts";

const NONE = [] as const;
/** How long a start of one's own may take before it is asked for again; while it is under way, that waits for it. */
const RESUME_MS = 4_000;

type CardData = { session: SessionId; title: string };

/** A thread's card: its name now, its state, and `line`. */
function ThreadLink({ data, line }: { readonly data: CardData; readonly line: string }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const thread = useSessionThread(data.session);
	// biome-ignore lint/a11y/useAnchorContent: the card's content is the link's.
	const link = <a href={links.href({ kind: "workspace", workspace: data.session })} />;
	return (
		<Card className={styles.card} render={link}>
			<span className={styles.cardHead}>
				<Text className={styles.title}>{thread?.title ?? data.title}</Text>
				{thread !== undefined &&
					(thread.state === "archived" || thread.state === "elsewhere" ? (
						<Text className={styles.quiet}>{t(thread.state === "archived" ? "putAway" : "elsewhere")}</Text>
					) : (
						<ThreadMark state={thread.state} />
					))}
			</span>
			<Text className={styles.quiet}>{line}</Text>
		</Card>
	);
}

export function SessionCard({ entry }: EntryRendererProps<CardData>) {
	const { t } = useMessages(messages);
	return <ThreadLink data={entry.data} line={t("ownChat")} />;
}

export const LineCard = ({ entry }: EntryRendererProps<CardData & { line: string }>) => (
	<ThreadLink data={entry.data} line={entry.data.line} />
);

/** Undoing the move that entry `at` of the chat made; `undone` is known once it was read. */
function useUndo(session: SessionId, at: number | undefined) {
	const held = useThreadsCalls();
	const action = useAction(held);
	const { overlap } = action;
	const [undone, setUndone] = useState<boolean>();
	useEffect(() => {
		if (held === undefined || at === undefined) return;
		let current = true;
		void overlap(async (ctx) => {
			const is = await held.plain.moveUndone({ session, entry: at }, ctx);
			if (current) setUndone((before) => before === true || is);
		});
		return () => {
			current = false;
		};
	}, [held, overlap, session, at]);
	const undo = async () => {
		if (held === undefined || at === undefined) return;
		const done = await action.run((ctx) => held.plain.undoMove({ session, entry: at }, ctx));
		if (done.kind === "done") setUndone(true);
	};
	return { undone, undo, pending: action.pending, error: action.error };
}

/** Where a topic left the chat: its thread's card, and Undo. */
export function MovedCard({
	entry,
	committed,
	session,
}: EntryRendererProps<CardData & { count: number; copied: number }>) {
	const { t } = useMessages(messages);
	const { count, copied, title } = entry.data;
	const { undone, undo, pending, error } = useUndo(session, committed?.id);
	const line = undone ? t("moveUndone") : count === 0 ? t("copiedOut", copied) : t("movedOut", count);
	return (
		<div className={styles.ask}>
			<ThreadLink data={entry.data} line={line} />
			{undone === false && count > 0 && <UndoButton title={title} pending={pending} undo={undo} />}
			<ErrorLine text={error} />
		</div>
	);
}

type UndoProps = { readonly title: string; readonly pending: boolean; readonly undo: () => void };
function UndoButton({ title, pending, undo }: UndoProps) {
	const { t } = useMessages(messages);
	return (
		<Button
			className={styles.undo}
			hierarchy="tertiary"
			aria-label={t("undoMove", title)}
			pending={pending}
			onClick={undo}
		>
			{t("undo")}
		</Button>
	);
}

/** The same for a topic that moved to a thread beside the chat, from the version before threads were sessions. */
export function OldMovedCard(
	props: EntryRendererProps<{ conversation: ConversationKey; title: string; count: number }>,
) {
	const { t } = useMessages(messages);
	const { count, title } = props.entry.data;
	const { undone, undo, pending, error } = useUndo(props.session, props.committed?.id);
	return (
		<div className={styles.ask}>
			<ThreadCard {...props} waits />
			<Text className={styles.quiet}>{undone ? t("moveUndone") : t("movedOut", count)}</Text>
			{undone === false && <UndoButton title={title} pending={pending} undo={undo} />}
			<ErrorLine text={error} />
		</div>
	);
}

export function BackMark({ entry }: EntryRendererProps<{ title: string }>) {
	const { t } = useMessages(messages);
	return (
		<Marker.Root>
			<Marker.Label>{t("movedBack", entry.data.title)}</Marker.Label>
		</Marker.Root>
	);
}

export function StayedMark({ entry }: EntryRendererProps<{ title: string; why: string }>) {
	const { t } = useMessages(messages);
	return <ErrorLine text={t("stayed", entry.data.title)} />;
}

/** A thread's first message: what was asked, and folded what it knows from the chat. */
export function AskNote({ entry }: EntryRendererProps<{ text: string; from: FromChat | null }>) {
	const { text, from } = entry.data;
	return (
		<div className={styles.ask}>
			<p className={styles.text}>{text}</p>
			{from !== null && <Background from={from} />}
		</div>
	);
}

/** Draws nothing: while the page is open, goes on with this person's starts that were cut off, and sets their marks. */
export function KeepThreads({ threads }: { readonly threads: readonly SessionThread[] }) {
	return threads.map(({ session, title, unfinished, unmarked }) => (
		<span key={session ?? title} hidden>
			{unfinished !== null && <Resume request={unfinished} />}
			{unmarked && session !== null && <Mark session={session} />}
		</span>
	));
}

function Resume({ request }: { readonly request: string }) {
	const held = useThreadsCalls();
	const { overlap } = useAction(held);
	useEffect(() => {
		if (held === undefined) return;
		const timer = setInterval(() => void overlap((ctx) => held.plain.resume({ request }, ctx)), RESUME_MS);
		return () => clearInterval(timer);
	}, [held, overlap, request]);
	return null;
}

/**
 * Pi Roam calls no answer new in a session its reader never opened, as it has no mark of theirs; the lowest mark makes the
 * first answer new. It never takes the place of a real one, since marks only rise.
 */
function Mark({ session }: { readonly session: SessionId }) {
	const hold = useHeld(MyMarks, {}, NONE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	useEffect(() => {
		if (held === undefined) return;
		const lowest = { workspace: session, row: session, mark: ReadAt.name, value: 1 };
		void overlap((ctx) => held.plain.set(lowest, ctx));
	}, [held, overlap, session]);
	return null;
}
