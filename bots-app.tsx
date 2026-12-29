// The Bots app: the bots and their chats at the start, and beside them a new chat, a chat or a bot's memory. The start
// box and the chat are the coding app's own parts. On a phone the list is the app's home and the rest opens over it.
import { Button, Container, Heading, Stack, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type RolePlaceRow, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	type AppProps,
	ErrorLine,
	type Held,
	useAction,
	useHeld,
	useLinkHref,
	useMessages,
	useRolePlaces,
	useSelection,
	useWorkspace,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import { SessionFrame, StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { type CSSProperties, useCallback, useEffect, useMemo, useState } from "react";
import styles from "./bots.module.css";
import { type Bot, Bots, Chats } from "./contract.ts";
import { MemoryPage } from "./memory-page.tsx";
import { messages } from "./messages.ts";
import type { BotsRoute } from "./route.ts";

const NO_READ = [] as const;
export type BotsHeld = Held<typeof Bots, typeof NO_READ>;
type Route = ViewRoute<BotsRoute>;

export function BotsAppView({ route }: AppProps<BotsRoute>) {
	const { t } = useMessages(messages);
	const hold = useHeld(Bots, {}, NO_READ);
	if (hold.kind === "loading") return null;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable")
		return (
			<Container>
				<Text>{t("ownersOnly")}</Text>
			</Container>
		);
	return <Loaded held={hold.held} route={route} />;
}

function Loaded({ held, route }: { readonly held: BotsHeld; readonly route: Route }) {
	const { t } = useMessages(messages);
	const { run, error } = useAction(held);
	const [bots, setBots] = useState<readonly Bot[]>();
	const load = useCallback(() => run(async (ctx) => setBots(await held.plain.list({}, ctx))), [run, held.plain]);
	useEffect(() => void load(), [load]);
	if (bots === undefined) return <ErrorLine text={error} />;
	const [first] = bots;
	if (first === undefined)
		return (
			<Container>
				<Text>{t("noBots", "~/Developer/personal/pi-bots")}</Text>
			</Container>
		);
	const at = route.value;
	const bot = ("bot" in at && bots.find(({ id }) => id === at.bot)) || first;
	return (
		<div className={styles.app} data-at={at.kind === "home" ? "list" : "main"}>
			<List bots={bots} route={route} />
			<main className={styles.main}>
				<div className={styles.back}>
					<Button hierarchy="tertiary" onClick={() => route.go({ kind: "home" })}>
						{`‹ ${t("back")}`}
					</Button>
				</div>
				{at.kind === "chat" ? (
					<div className={styles.fill}>
						<SessionFrame session={at.session} />
					</div>
				) : at.kind === "memory" ? (
					<div className={styles.fill}>
						<MemoryPage
							key={bot.id}
							bot={bot}
							held={held}
							onChat={() => route.go({ kind: "new", bot: bot.id })}
						/>
					</div>
				) : (
					<NewChat bots={bots} bot={bot} held={held} route={route} onSetUp={load} />
				)}
			</main>
		</div>
	);
}

function List({ bots, route }: { readonly bots: readonly Bot[]; readonly route: Route }) {
	const { t } = useMessages(messages);
	const linkHref = useLinkHref();
	const at = route.value;
	const [first] = bots;
	return (
		<nav className={styles.nav} aria-label={t("title")}>
			<button
				type="button"
				className={styles.item}
				aria-current={at.kind === "new" || at.kind === "home" ? "page" : undefined}
				onClick={() => first && route.go({ kind: "new", bot: first.id })}
			>
				<span className={styles.name}>{t("newChat")}</span>
			</button>
			<a className={styles.item} href={linkHref("/?app=abhi.goals.app")}>
				<span className={styles.name}>{t("today")}</span>
			</a>
			<Text className={styles.label}>{t("yourBots")}</Text>
			{bots.map((bot) => (
				<button
					key={bot.id}
					type="button"
					className={styles.item}
					aria-current={at.kind === "memory" && at.bot === bot.id ? "page" : undefined}
					onClick={() => route.go({ kind: "memory", bot: bot.id })}
				>
					<Face bot={bot.id} />
					<span className={styles.name}>{bot.name}</span>
				</button>
			))}
			<Text className={styles.label}>{t("pastChats")}</Text>
			{bots.every(({ project }) => project === undefined) && <Text className={styles.label}>{t("noChats")}</Text>}
			{bots.map(({ id, project }) => project && <PastChats key={id} bot={id} project={project} route={route} />)}
		</nav>
	);
}

/** One bot's chats, the newest first; nothing for a project that is gone. */
function PastChats({
	bot,
	project,
	route,
}: {
	readonly bot: string;
	readonly project: WorkspaceId;
	readonly route: Route;
}) {
	const { t } = useMessages(messages);
	const chats = useSelection(Chats, { workspace: project });
	const action = useAction();
	if (chats.kind !== "ready") return null;
	const at = route.value;
	return (
		<>
			{chats.rows.map(({ row, name }) => {
				const session = sessionOf(row as WorkspaceId);
				return (
					<button
						key={row}
						type="button"
						className={styles.item}
						aria-current={at.kind === "chat" && at.session === session ? "page" : undefined}
						onClick={() => route.go({ kind: "chat", session })}
					>
						<Face bot={bot} />
						<span className={styles.name}>{name}</span>
					</button>
				);
			})}
			{chats.moreAfter && (
				<Button hierarchy="tertiary" pending={action.pending} onClick={() => action.run((ctx) => chats.more(ctx))}>
					{t("more")}
				</Button>
			)}
		</>
	);
}

type NewChatProps = {
	readonly bots: readonly Bot[];
	readonly bot: Bot;
	readonly held: BotsHeld;
	readonly route: Route;
	readonly onSetUp: () => void;
};

function NewChat({ bots, bot, held, route, onSetUp }: NewChatProps) {
	const { t } = useMessages(messages);
	return (
		<>
			<fieldset className={styles.pick} aria-label={t("chatWith")} style={{ border: 0, margin: 0 }}>
				<Text className={styles.quiet}>{t("chatWith")}</Text>
				{bots.map((each) => (
					<Button
						key={each.id}
						hierarchy={each.id === bot.id ? "primary" : "secondary"}
						aria-pressed={each.id === bot.id}
						onClick={() => route.replace({ kind: "new", bot: each.id })}
					>
						{each.name}
					</Button>
				))}
			</fieldset>
			<div className={styles.fill}>
				{bot.project === undefined ? (
					<SetUp key={bot.id} bot={bot} held={held} onDone={onSetUp} />
				) : (
					<StartComposer
						key={bot.id}
						place={bot.project}
						onStarted={(session) => route.go({ kind: "chat", session })}
					/>
				)}
			</div>
		</>
	);
}

const MAKES_PROJECT = { makes: Project } as const;
const pathOf = ({ path }: RolePlaceRow): string => path.map(({ name }) => name).join(" › ");

type SetUpProps = { readonly bot: Bot; readonly held: BotsHeld; readonly onDone: () => void };

/** Makes the bot's project in a place the person picks, as New Project would, or takes the one of its name there. */
function SetUp({ bot, held, onDone }: SetUpProps) {
	const { t } = useMessages(messages);
	const places = useRolePlaces(PI_WORKSPACE, MAKES_PROJECT);
	const [picked, setPicked] = useState<WorkspaceId>();
	const rows = useMemo(
		() => (places.kind === "ready" ? [...places.rows].sort((a, b) => pathOf(a).localeCompare(pathOf(b))) : []),
		[places],
	);
	if (places.kind === "loading") return null;
	// Their own space rather than the whole Pi, where everyone would see the bots' chats.
	const place = picked ?? (rows.find(({ path }) => path.length > 1) ?? rows[0])?.workspace;
	return (
		<Stack gap="medium" className={styles.page}>
			<Heading level={1} size={3}>
				{t("setUpTitle", bot.name)}
			</Heading>
			{place === undefined ? (
				<Text>{t("nowhere")}</Text>
			) : (
				<>
					<Text>{t("setUpWhy", bot.name)}</Text>
					<label>
						{t("setUpWhere")}{" "}
						<select value={place} onChange={(event) => setPicked(event.target.value as WorkspaceId)}>
							{rows.map((row) => (
								<option key={row.workspace} value={row.workspace}>
									{pathOf(row)}
								</option>
							))}
						</select>
					</label>
					<MakeProject key={place} place={place} bot={bot} held={held} onDone={onDone} />
				</>
			)}
		</Stack>
	);
}

const CHILDREN = ["children"] as const;

function MakeProject({ place, bot, held, onDone }: SetUpProps & { readonly place: WorkspaceId }) {
	const { t } = useMessages(messages);
	const hold = useWorkspace(place, CHILDREN);
	const action = useAction();
	if (hold.kind !== "ready") return null;
	const { can, data } = hold.held;
	const known = data.children.rows.find(({ name, kind }) => name === bot.name && kind === Project.name);
	const setUp = () =>
		action.run(async (ctx) => {
			const project =
				known?.workspace ??
				(await can.make?.makeWorkspace({ kind: Project.name, name: bot.name, input: { folder: bot.folder } }, ctx))
					?.workspace;
			if (project === undefined) return;
			await held.plain.setProject({ bot: bot.id, project }, ctx);
			onDone();
		});
	return (
		<div>
			<Button hierarchy="primary" pending={action.pending} disabled={can.make === undefined} onClick={setUp}>
				{t("setUp")}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}

const COLORS = ["#2f7f9b", "#b4602b", "#5f8527", "#8a5a9e", "#a8474f", "#4f6bb0"];
const KNOWN: Readonly<Record<string, number>> = { pi: 0, work: 1, learning: 2 };

/** A bot's face, in a color of its own: a mark beside its name, which says who it is. */
export function Face({ bot }: { readonly bot: string }) {
	const sum = [...bot].reduce((total, letter) => total + letter.charCodeAt(0), 0);
	const color = COLORS[KNOWN[bot] ?? 3 + (sum % 3)];
	return (
		<svg className={styles.face} style={{ "--bot": color } as CSSProperties} viewBox="0 0 24 24" aria-hidden="true">
			<rect x="1" y="2" width="22" height="20" rx={bot === "pi" ? 10 : 5} fill="currentColor" />
			<rect x="7.5" y="9" width="3" height="6" rx="1.5" fill="#fff" />
			<rect x="13.5" y="9" width="3" height="6" rx="1.5" fill="#fff" />
		</svg>
	);
}
