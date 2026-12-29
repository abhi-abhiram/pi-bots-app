// The bots' threads in the sidebar, right below Pinned, where the bots are: a row of the coding app takes nothing below
// it from another plugin.
import { SideNavigation } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { useLinks, useMessages, useTargetNames } from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import { useId } from "react";
import styles from "./bots.module.css";
import { useBots } from "./bots-data.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { ThreadWorking } from "./thread-parts.tsx";
import { type Thread, useThreads } from "./threads-data.ts";

const RECENT = 6;

function ThreadsSection() {
	const hold = useBots();
	const sessions = hold.kind === "ready" ? hold.held.data.bots.map(({ session }) => session) : [];
	// An archived bot has no name here.
	const names = useTargetNames({ workspaces: sessions });
	return sessions.map((session) => {
		const name = names.workspaces.get(session)?.name;
		return name === undefined ? null : <BotThreads key={session} session={session} name={name} />;
	});
}

function BotThreads({ session, name }: { readonly session: SessionId; readonly name: string }) {
	const { t } = useMessages(messages);
	const label = useId();
	const links = useLinks();
	const threads = useThreads(session);
	if (threads === undefined || threads.length === 0) return null;
	return (
		<SideNavigation.Root aria-labelledby={label}>
			<SideNavigation.Group aria-labelledby={label} role="group">
				<SideNavigation.GroupLabel className={styles.railLabel} id={label}>
					{t("threadsOf", name)}
				</SideNavigation.GroupLabel>
				<SideNavigation.List>
					{threads.slice(0, RECENT).map(({ conversation, title, state }) => (
						<SideNavigation.Item key={conversation}>
							<SideNavigation.Link
								href={links.href(
									{ kind: "workspace", workspace: session },
									{ kind: "app", app: CodingApp, piece: ["~side", SubagentPane.part, conversation] },
								)}
							>
								<span className={styles.railThread}>
									<span className={styles.title}>{title}</span>
									<State state={state} />
								</span>
							</SideNavigation.Link>
						</SideNavigation.Item>
					))}
				</SideNavigation.List>
			</SideNavigation.Group>
		</SideNavigation.Root>
	);
}

function State({ state }: { readonly state: Thread["state"] }) {
	const { t } = useMessages(messages);
	if (state === "done") return null;
	if (state === "working") return <ThreadWorking />;
	return <span className={state === "new" ? styles.fresh : styles.quiet}>{t(state === "new" ? "isNew" : state)}</span>;
}

/** Pinned is 10, the places 50. */
export const THREADS_SECTION: CodingRailSection = {
	slot: "body",
	part: botsPlugin.id("threads"),
	order: 11,
	component: ThreadsSection,
};
