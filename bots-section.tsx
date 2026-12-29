// The bots in the coding app's sidebar: each opens a new chat, its brain its memory, and its latest chats are below it,
// drawn as the sidebar's own rows (their menu, marks and pins). Nothing for a reader who isn't an owner.
import { Button, SideNavigation } from "@earendil-works/elanor-react";
import type { SelectionRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NeurologyIcon,
	useAction,
	useLinks,
	useMessages,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import { type CodingRailSection, type RailRow, RailRowView } from "@earendil-works/pi-roam/v1/web/coding";
import { useModalRouteHref, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { type ComponentProps, useId, useState } from "react";
import styles from "./bots.module.css";
import { useBots } from "./bots-data.ts";
import { type Bot, BotPanelRoute, Chats } from "./contract.ts";
import { Face } from "./face.tsx";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";

type SectionProps = ComponentProps<CodingRailSection["component"]>;
type Model = SectionProps["model"];

/** A bot's chats shown at first. */
const LATEST = 5;

function BotsSection({ model }: SectionProps) {
	const { t } = useMessages(messages);
	const label = useId();
	const answer = useBots();
	if (answer.kind === "failed") return <ErrorLine text={answer.error} />;
	if (answer.kind !== "ready" || answer.bots.length === 0) return null;
	return (
		<SideNavigation.Root aria-labelledby={label}>
			<SideNavigation.Group aria-labelledby={label} role="group">
				<SideNavigation.GroupLabel className={styles.groupLabel} id={label}>
					{t("title")}
				</SideNavigation.GroupLabel>
				<SideNavigation.List>
					{answer.bots.map((bot) => (
						<BotItem key={bot.id} bot={bot} project={answer.projects.get(bot.id)} model={model} />
					))}
				</SideNavigation.List>
			</SideNavigation.Group>
		</SideNavigation.Root>
	);
}

type ItemProps = {
	readonly bot: Bot;
	readonly project: WorkspaceId | undefined;
	readonly model: Model;
};

function BotItem({ bot, project, model }: ItemProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const panel = useModalRouteHref()(BotPanelRoute, [bot.id]);
	const route = useRoute();
	const here = route.kind === "target" && route.target.kind === "workspace" && route.target.workspace === project;
	return (
		<SideNavigation.Item>
			<div className={styles.line} data-here={here || undefined}>
				<Face bot={bot.id} />
				<a
					className={styles.link}
					aria-current={here ? "page" : undefined}
					href={project === undefined ? panel : links.href({ kind: "workspace", workspace: project })}
				>
					{bot.name}
				</a>
				<a
					className={styles.memory}
					aria-label={t("openMemory", bot.name)}
					title={t("openMemory", bot.name)}
					href={panel}
				>
					<NeurologyIcon />
				</a>
			</div>
			{project !== undefined && <LatestChats project={project} model={model} />}
		</SideNavigation.Item>
	);
}

function LatestChats({ project, model }: { readonly project: WorkspaceId; readonly model: Model }) {
	const { t } = useMessages(messages);
	const chats = useSelection(Chats, { workspace: project });
	const action = useAction();
	const [all, setAll] = useState(false);
	if (chats.kind === "failed") return <ErrorLine text={chats.error} />;
	if (chats.kind !== "ready" || chats.rows.length === 0) return null;
	const more = all ? chats.moreAfter : chats.moreAfter || chats.rows.length > LATEST;
	const showMore = () => (all ? void action.run((ctx) => chats.more(ctx)) : setAll(true));
	return (
		<SideNavigation.List className={styles.chats}>
			{(all ? chats.rows : chats.rows.slice(0, LATEST)).map((row) => (
				<SideNavigation.Item key={row.row}>
					<RailRowView model={model} row={railRowOf(row)} />
				</SideNavigation.Item>
			))}
			{more && (
				<Button hierarchy="tertiary" pending={action.pending} onClick={showMore}>
					{t("more")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</SideNavigation.List>
	);
}

/** A chat as the sidebar draws a session a list names (as its Pinned group does): the reader is present in each. */
function railRowOf({
	row,
	kind,
	name,
	parent,
	touchedAt,
	attention,
	summary,
	marks,
}: SelectionRow<WorkspaceId>): RailRow {
	return {
		kind: "workspace",
		workspace: row,
		workspaceKind: kind,
		name,
		path: [parent, row],
		presence: { kind: "present", touchedAt, attention, summary, marks },
		access: undefined,
	};
}

/** Above Pinned (order 10). */
export const BOTS_SECTION: CodingRailSection = {
	slot: "body",
	part: botsPlugin.id("bots"),
	order: 5,
	component: BotsSection,
};
