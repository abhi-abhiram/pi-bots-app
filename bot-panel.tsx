// A bot's panel, over whatever page shows: the bots' setup before their first chat, and the bot's memory.
import { Button, Drawer, Heading, IconButton, Modal, Stack, Text } from "@earendil-works/elanor-react";
import { type Context, PI_WORKSPACE, type RolePlaceRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	CloseIcon,
	ErrorLine,
	useAction,
	useLinks,
	useMessages,
	useNarrowViewport,
	useRolePlaces,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, type ModalRouteProps, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "./bots.module.css";
import { type BotProjects, type BotsHeld, useBots } from "./bots-data.ts";
import type { Bot } from "./contract.ts";
import { Face } from "./face.tsx";
import { MemoryParts } from "./memory-parts.tsx";
import { messages } from "./messages.ts";

/** The panel's frame: a dialog on a desktop, a sheet on a phone. */
export function BotPanel({ route, close }: ModalRouteProps<string>) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const scope = useOverlayCommandScope();
	const answer = useBots();
	const bot = answer.kind === "ready" ? answer.bots.find(({ id }) => id === route.value) : undefined;
	const Frame = narrow ? Drawer : Modal;
	return (
		<Frame.Root open onOpenChange={(open: boolean) => !open && close()}>
			<Frame.Portal>
				<Frame.Backdrop />
				<Frame.Viewport>
					<Frame.Popup className={narrow ? styles.sheet : styles.modal} ref={scope.ref}>
						<CommandScopeProvider scope={scope}>
							<div className={styles.head}>
								{bot !== undefined && <Face bot={bot.id} />}
								<div className={styles.grow}>
									<Frame.Title>{bot?.name ?? t("title")}</Frame.Title>
									{bot?.about && <Text className={`${styles.quiet} ${styles.about}`}>{bot.about}</Text>}
								</div>
								<Frame.Close render={<IconButton aria-label={t("close")} density="default" />}>
									<CloseIcon />
								</Frame.Close>
							</div>
							<div className={styles.body}>
								{answer.kind === "failed" && <ErrorLine text={answer.error} />}
								{answer.kind === "unavailable" && <Text>{t("ownersOnly")}</Text>}
								{answer.kind === "ready" && bot === undefined && <Text>{t("noBot")}</Text>}
								{answer.kind === "ready" && bot !== undefined && (
									<BotParts key={bot.id} bot={bot} {...answer} />
								)}
							</div>
						</CommandScopeProvider>
					</Frame.Popup>
				</Frame.Viewport>
			</Frame.Portal>
		</Frame.Root>
	);
}

type BotPartsProps = {
	readonly bot: Bot;
	readonly bots: readonly Bot[];
	readonly held: BotsHeld;
	readonly projects: BotProjects;
};

function BotParts({ bot, bots, held, projects }: BotPartsProps) {
	const links = useLinks();
	// Where the projects are being made: kept while it makes the other bots', after this one's is there.
	const [home, setHome] = useState<WorkspaceId>();
	const done = (made: BotProjects) => {
		setHome(undefined);
		const project = made.get(bot.id);
		if (project !== undefined) links.open({ kind: "workspace", workspace: project });
	};
	return (
		<Stack gap="large" align="stretch">
			{home !== undefined ? (
				<MakeProjects home={home} bots={bots} held={held} projects={projects} onDone={done} />
			) : (
				!projects.has(bot.id) && <SetUp bots={bots} onHome={setHome} />
			)}
			<MemoryParts bot={bot} held={held} />
		</Stack>
	);
}

const MAKES_PROJECT = { makes: Project } as const;
const pathOf = ({ path }: RolePlaceRow): string => path.map(({ name }) => name).join(" › ");

type SetUpProps = { readonly bots: readonly Bot[]; readonly onHome: (home: WorkspaceId) => void };

/** Makes a place for the bots' chats, in one the person picks: a project of all, for one of each bot (`MakeProjects`). */
function SetUp({ bots, onHome }: SetUpProps) {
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
		<Stack gap="medium">
			<Heading level={2} size={4}>
				{t("setUpTitle")}
			</Heading>
			{place === undefined ? (
				<Text>{t("nowhere")}</Text>
			) : (
				<>
					<Text>{t("setUpWhy")}</Text>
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
					<MakeHome key={place} place={place} folder={bots[0]?.folder ?? ""} onMade={onHome} />
				</>
			)}
		</Stack>
	);
}

const CHILDREN = ["children"] as const;

/** What makes projects in `place`: one named `name` that is there already is taken. */
function useProjects(place: WorkspaceId) {
	const hold = useWorkspace(place, CHILDREN);
	if (hold.kind !== "ready") return undefined;
	const { can, data } = hold.held;
	const { make } = can;
	if (make === undefined) return undefined;
	return async (name: string, folder: string, ctx: Context): Promise<WorkspaceId> => {
		const known = data.children.rows.find((row) => row.name === name && row.kind === Project.name);
		if (known !== undefined) return known.workspace;
		return (await make.makeWorkspace({ kind: Project.name, name, input: { folder } }, ctx)).workspace;
	};
}

type MakeHomeProps = {
	readonly place: WorkspaceId;
	readonly folder: string;
	readonly onMade: (home: WorkspaceId) => void;
};

function MakeHome({ place, folder, onMade }: MakeHomeProps) {
	const { t } = useMessages(messages);
	const project = useProjects(place);
	const action = useAction();
	// A bot's memory is `<all bots>/<bot>/memory`.
	const all = folder.split("/").slice(0, -2).join("/");
	return (
		<div>
			<Button
				hierarchy="primary"
				pending={action.pending}
				disabled={project === undefined}
				onClick={() => action.run(async (ctx) => project && onMade(await project(t("title"), all, ctx)))}
			>
				{t("setUp")}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}

type MakeProjectsProps = Omit<BotPartsProps, "bot"> & {
	readonly home: WorkspaceId;
	/** Given every bot's project. */
	readonly onDone: (made: BotProjects) => void;
};

/** Makes each bot's project as soon as the place for them is there, and again on a press where that failed. */
function MakeProjects({ home, bots, held, projects, onDone }: MakeProjectsProps) {
	const { t } = useMessages(messages);
	const project = useProjects(home);
	const { run, pending, error } = useAction();
	const make = () =>
		run(async (ctx) => {
			if (project === undefined) return;
			const made = new Map(projects);
			for (const { id, name, folder } of bots) {
				if (made.has(id)) continue;
				const workspace = await project(name, folder, ctx);
				await held.plain.setProject({ bot: id, project: workspace }, ctx);
				made.set(id, workspace);
			}
			onDone(made);
		});
	const started = useRef(false);
	useEffect(() => {
		if (project === undefined || started.current) return;
		started.current = true;
		void make();
	});
	if (error === undefined) return null;
	return (
		<div>
			<ErrorLine text={error} />
			<Button hierarchy="primary" pending={pending} onClick={make}>
				{t("setUp")}
			</Button>
		</div>
	);
}
