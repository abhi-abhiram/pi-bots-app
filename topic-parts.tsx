// A chat's topics on the page: the buttons in a bot's composer, the marks in its transcript, and the past topics beside it.
import { Button, Marker, Search, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import {
	ErrorLine,
	RestartAltIcon,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type EntryRendererProps,
	type SidePartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import styles from "./bots.module.css";
import { useBotOf } from "./bots-data.ts";
import { type Topic, Topics } from "./contract.ts";
import { messages } from "./messages.ts";
import { MemoryPane, TopicsPane } from "./panes.ts";

const NONE = [] as const;
const ACTIVITY = ["activity"] as const;

/** When the session last had an input or an answer. */
function useTouchedAt(session: SessionId): number | undefined {
	const hold = useWorkspace(session, ACTIVITY);
	return hold.kind === "ready" ? hold.held.data.activity.touchedAt : undefined;
}

export function NewTopicButton({ where: { session }, focus }: ComposerButtonProps) {
	return useBotOf(session) && session ? <NewTopic key={session} session={session} focus={focus} /> : null;
}

function NewTopic({ session, focus }: { readonly session: SessionId; readonly focus: () => void }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Topics, { session }, NONE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const touchedAt = useTouchedAt(session);
	// Begun here with nothing said since: Undo stands in the button's place.
	const [begunAt, setBegunAt] = useState<number>();
	const send = held?.can.send;
	if (send === undefined) return null;
	const undoes = begunAt !== undefined && begunAt === touchedAt;
	const press = async () => {
		const result = await action.run((ctx) => (undoes ? send.back(ctx) : send.fresh(ctx)));
		if (result.kind === "done") setBegunAt(undoes ? undefined : touchedAt);
		focus();
	};
	return (
		<>
			<Button hierarchy="tertiary" pending={action.pending} onClick={press}>
				{t(undoes ? "undoTopic" : "newTopic")}
			</Button>
			<ErrorLine text={action.error} />
		</>
	);
}

export function PastTopicsButton({ where: { session } }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	if (useBotOf(session) === undefined || side === undefined) return null;
	return (
		<Button hierarchy="tertiary" onClick={() => side.open(TopicsPane)}>
			{t("pastTopics")}
		</Button>
	);
}

export function MemoryButton({ where: { session } }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	if (useBotOf(session) === undefined || side === undefined) return null;
	return (
		<Button hierarchy="tertiary" onClick={() => side.open(MemoryPane)}>
			{t("memory")}
		</Button>
	);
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

/** How long typing rests before it searches. */
const REST_MS = 200;

export function PastTopics({ session, conversation }: SidePartProps<undefined>) {
	const { t, locale } = useMessages(messages);
	const links = useLinks();
	const hold = useHeld(Topics, { session }, NONE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const { overlap, error } = useAction(held);
	const again = useAction(held);
	const touchedAt = useTouchedAt(session);
	const [query, setQuery] = useState("");
	const [found, setFound] = useState<{ readonly query: string; readonly topics: readonly Topic[] }>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `touchedAt`: read again after each message.
	useEffect(() => {
		if (read === undefined) return;
		let current = true;
		const timer = setTimeout(
			() =>
				overlap(async (ctx) => {
					const topics = await read.list({ query }, ctx);
					if (current) setFound({ query, topics });
				}),
			query === "" ? 0 : REST_MS,
		);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [read, overlap, query, touchedAt]);
	const show = (piece: readonly string[]) =>
		links.open({ kind: "workspace", workspace: session }, { kind: "app", app: CodingApp, piece });
	const goOn = async ({ id }: Topic) => {
		const send = held?.can.send;
		if (send === undefined) return;
		const result = await again.run((ctx) => send.again({ topic: id }, ctx));
		if (result.kind === "done") show([]);
	};
	const day = (at: number) => new Date(at).toLocaleDateString(locale, { dateStyle: "medium" });
	return (
		<div className={styles.pane}>
			<Search aria-label={t("search")} placeholder={t("search")} value={query} onValueChange={setQuery} />
			<ErrorLine text={hold.kind === "failed" ? hold.error : (error ?? again.error)} />
			{found?.topics.length === 0 && (
				<Text className={styles.quiet}>{found.query === "" ? t("noTopics") : t("noMatch", found.query)}</Text>
			)}
			<div>
				{found?.topics.map((topic) => (
					<div key={topic.id} className={styles.row}>
						<button
							type="button"
							className={styles.topic}
							onClick={() => show(["~c", conversation, "~entry", String(topic.entry)])}
						>
							<span>{topic.title}</span>
							<span className={styles.quiet}>{topic.line}</span>
							<span className={styles.quiet}>{topic.current ? t("now") : day(topic.at)}</span>
						</button>
						{!topic.current && held?.can.send !== undefined && (
							<Button
								hierarchy="tertiary"
								aria-label={t("goOnWith", topic.title)}
								disabled={again.pending}
								onClick={() => goOn(topic)}
							>
								{t("goOn")}
							</Button>
						)}
					</div>
				))}
			</div>
		</div>
	);
}
