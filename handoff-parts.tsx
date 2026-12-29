// Work handed to a session, in the conversation that asked: a card that opens the session, and its result.
import { Card, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useLinks, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "./bots.module.css";
import type { HandoffResult } from "./handoff-contract.ts";
import { messages } from "./messages.ts";
import { ThreadWorking } from "./thread-parts.tsx";

const ACTIVITY = ["activity"] as const;

export function HandoffCard({ entry }: EntryRendererProps<{ session: SessionId; name: string }>) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { session, name } = entry.data;
	const hold = useWorkspace(session, ACTIVITY);
	const working = hold.kind === "ready" && hold.held.data.activity.attention === "working";
	return (
		<Card
			className={styles.card}
			// biome-ignore lint/a11y/useAnchorContent: the card's content is its content.
			render={<a aria-label={t("openSession", name)} href={links.href({ kind: "workspace", workspace: session })} />}
		>
			<span className={styles.cardHead}>
				<Text className={styles.title}>{t("handedTo", name)}</Text>
				{working && <ThreadWorking />}
			</span>
			<Text className={styles.quiet}>{t("inSession")}</Text>
		</Card>
	);
}

const TITLES = {
	answered: "resultAnswered",
	failed: "resultFailed",
	stopped: "resultStopped",
	lost: "resultLost",
} as const satisfies Record<HandoffResult["end"], string>;

/** Folded: the bot says what matters in its answer to it. */
export function HandoffResultNote({ entry }: EntryRendererProps<HandoffResult>) {
	const { t } = useMessages(messages);
	const { name, end, text } = entry.data;
	const title = t(TITLES[end], name);
	if (text === "") return <Text className={styles.quiet}>{title}</Text>;
	return (
		<details className={styles.fromChat}>
			<summary>{title}</summary>
			<p className={styles.text}>{text}</p>
		</details>
	);
}
