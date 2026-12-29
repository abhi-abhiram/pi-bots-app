// The threads that ask for the person, in the sidebar right below Pinned, where the bots are: a row of the coding app
// takes nothing below it from another plugin.
import { SideNavigation } from "@earendil-works/elanor-react";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { useLinks, useMessages, useTargetNames } from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import { useId } from "react";
import styles from "./bots.module.css";
import { useBots } from "./bots-data.ts";
import type { Bot } from "./contract.ts";
import { messages } from "./messages.ts";
import { ThreadsPane } from "./panes.ts";
import { botsPlugin } from "./plugin.ts";
import { useSessionThreads } from "./sessions-data.ts";
import { KeepThreads } from "./sessions-parts.tsx";
import { ThreadMark } from "./thread-parts.tsx";
import { type ThreadState, useThreads } from "./threads-data.ts";

/** The most a bot lists here; the panel has all of them. */
const LISTED = 5;
/** The states that ask for the person: a result they have read asks for nothing. */
const ASKING: readonly string[] = ["starting", "working", "asks", "new", "failed"];

function ThreadsSection() {
	const hold = useBots();
	const bots = hold.kind === "ready" ? hold.held.data.bots : [];
	// An archived bot has no name here.
	const names = useTargetNames({ workspaces: bots.map(({ session }) => session) });
	return bots.map((bot) => {
		const name = names.workspaces.get(bot.session)?.name;
		return name === undefined ? null : <BotThreads key={bot.id} bot={bot} name={name} />;
	});
}

type Row = {
	readonly key: string;
	readonly title: string;
	readonly state: ThreadState;
	readonly at: number;
	readonly href: string | undefined;
};

function BotThreads({ bot, name }: { readonly bot: Bot; readonly name: string }) {
	const { t } = useMessages(messages);
	const label = useId();
	const links = useLinks();
	const sessions = useSessionThreads(bot.id) ?? [];
	const beside = (...piece: readonly string[]) =>
		links.href(
			{ kind: "workspace", workspace: bot.session },
			{ kind: "app", app: CodingApp, piece: ["~side", ...piece] },
		);
	const rows: Row[] = (useThreads(bot.session) ?? []).map(({ conversation, ...thread }) => ({
		...thread,
		key: conversation,
		href: beside(SubagentPane.part, conversation),
	}));
	for (const { title, session, state, at } of sessions)
		if (state !== "archived" && state !== "elsewhere")
			rows.push({
				key: session ?? title,
				title,
				state,
				at,
				href: session === null ? undefined : links.href({ kind: "workspace", workspace: session }),
			});
	const threads = rows.filter(({ state }) => ASKING.includes(state)).sort((a, b) => b.at - a.at);
	const keep = <KeepThreads threads={sessions} />;
	if (threads.length === 0) return keep;
	const more = threads.length - LISTED;
	return (
		<>
			{keep}
			<SideNavigation.Root aria-labelledby={label}>
				<SideNavigation.Group aria-labelledby={label} role="group">
					<SideNavigation.GroupLabel className={styles.railLabel} id={label}>
						{t("threadsOf", name)}
					</SideNavigation.GroupLabel>
					<SideNavigation.List>
						{threads.slice(0, LISTED).map(({ key, title, state, href }) => (
							<SideNavigation.Item key={key}>
								<SideNavigation.Link {...(href === undefined ? {} : { href })}>
									<span className={styles.railThread}>
										<span className={styles.title}>{title}</span>
										<ThreadMark state={state} />
									</span>
								</SideNavigation.Link>
							</SideNavigation.Item>
						))}
						{[...(more > 0 ? [t("moreThreads", more)] : []), t("allThreads")].map((words) => (
							<SideNavigation.Item key={words}>
								<SideNavigation.Link href={beside(ThreadsPane.part)}>
									<span className={`${styles.railThread} ${styles.quiet}`}>{words}</span>
								</SideNavigation.Link>
							</SideNavigation.Item>
						))}
					</SideNavigation.List>
				</SideNavigation.Group>
			</SideNavigation.Root>
		</>
	);
}

/** Pinned is 10, the places 50. */
export const THREADS_SECTION: CodingRailSection = {
	slot: "body",
	part: botsPlugin.id("threads"),
	order: 11,
	component: ThreadsSection,
};
