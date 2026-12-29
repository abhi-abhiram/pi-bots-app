// The bots' projects: a top-level project "Bots", in it one for each bot, whose folder is the bot's memory. In that live
// the bot's main chat and its threads.
//
// All of it is made and moved as the person who asks, so their own rights decide. What a chat would lose by moving is read
// before anything is made or stored: a new project has nothing of its own, so the way to it takes the same as the way to
// the place it will be in.
import {
	arr,
	type ChildRow,
	type Ctx,
	type FacetHost,
	forbidden,
	invalid,
	MovePreview,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	type Reference,
	type Self,
	type SessionId,
	str,
	union,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { Things } from "@earendil-works/pi-roam/v1/server";
import type { Losses, ToProject } from "./contract.ts";
import { botsFolder, memoryOf } from "./folder.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";

type Asker = Ctx<PiRoamPrincipal>;

/** The name of the top-level project. */
const ROOT = "Bots";

/** The project of bot `bot`, its folder's name. */
const Home = obj({ bot: str(), project: WorkspaceId });

const Stored = botsPlugin.document("projects", {
	version: 1,
	schema: obj({ root: union([WorkspaceId, nul()]), homes: arr(Home) }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ root: null, homes: [] }),
});

/** Where the bots live. Server only; it checks no caller. */
export const ProjectStore = botsPlugin.local("project-store", {
	version: 1,
	params: {},
	members: {
		root: union([WorkspaceId, nul()]),
		homes: arr(Home),
		setRoot: method(obj({ root: WorkspaceId })),
		setHome: method(Home),
	},
});

export function serveProjects(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ProjectStore, (_params, self) => {
		const stored = self.document(Stored);
		return {
			root: self.derive([stored], ([{ root }]) => root),
			homes: self.derive([stored], ([{ homes }]) => homes),
			setRoot: async ({ root }, ctx) => {
				await stored.change((draft) => {
					draft.root = root;
				}, ctx);
				return null;
			},
			setHome: async (home, ctx) => {
				await stored.change((draft) => {
					draft.homes = [...draft.homes.filter(({ bot }) => bot !== home.bot), home];
				}, ctx);
				return null;
			},
		};
	});
}

/** One at a time, over all callers: two that find no project yet would each make one. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(act: () => Promise<T>): Promise<T> {
	const mine = last.then(act, act);
	last = mine;
	return mine;
}

export function projects(self: Self<PiRoamPrincipal>) {
	const store = self.get(ProjectStore, {});
	const things = self.get(Things, {});

	const placeOf = (workspace: WorkspaceId, ctx: Asker): Promise<Reference<typeof Workspace>> =>
		ctx.get(Workspace, { workspace });
	const childrenOf = async (workspace: WorkspaceId, ctx: Asker): Promise<readonly ChildRow[]> =>
		(await until((await placeOf(workspace, ctx)).children, () => true, ctx))!.rows;
	const isLive = async (workspace: WorkspaceId, ctx: Asker): Promise<boolean> =>
		(await things.archivedOf({ workspaces: [workspace] }, ctx))[0]?.archived === false;

	/** The project "Bots": the one that was made, or one the person has at the top. */
	const findRoot = async (ctx: Asker): Promise<WorkspaceId | undefined> => {
		const known = store.root.value;
		if (known !== null && (await isLive(known, ctx))) return known;
		const rows = await childrenOf(await things.pi({}, ctx), ctx);
		return rows.find(({ kind, name }) => kind === Project.name && name === ROOT)?.workspace;
	};
	const makeProject = async (parent: WorkspaceId, name: string, folder: string, ctx: Asker) => {
		const maker = withTicks(await placeOf(parent, ctx), "make");
		if (maker === undefined) throw forbidden("bots: no project there", { message: messages.message("nowhere") });
		const input = { folder, private: true };
		return (await maker.makeWorkspace({ kind: Project.name, name, input }, ctx)).workspace;
	};
	const makeHome = async (bot: string, name: string, ctx: Asker): Promise<WorkspaceId> => {
		const root = (await findRoot(ctx)) ?? (await makeProject(await things.pi({}, ctx), ROOT, botsFolder(), ctx));
		if (store.root.value !== root) await store.setRoot({ root }, ctx);
		const known = store.homes.value.find((home) => home.bot === bot)?.project;
		if (known !== undefined && (await isLive(known, ctx))) return known;
		// One with nothing in it is left from a try that was cut off.
		for (const row of await childrenOf(root, ctx))
			if (
				row.kind === Project.name &&
				row.name === name &&
				!store.homes.value.some(({ project }) => project === row.workspace) &&
				(await childrenOf(row.workspace, ctx)).length === 0
			)
				return row.workspace;
		return makeProject(root, name, memoryOf(bot), ctx);
	};
	/** Admin in its own project, for a bot's agents: Pi Roam lets only those make Private sessions, its threads, there. */
	const letIn = async (project: WorkspaceId, session: SessionId, ctx: Asker) => {
		const share = withTicks(await placeOf(project, ctx), "share");
		if (share === undefined) throw forbidden("bots: you may not share the bot's project");
		await share.setRole({ party: { kind: "agent", session }, role: "admin" }, ctx);
	};

	const parentOf = async (session: SessionId, ctx: Asker): Promise<WorkspaceId> => {
		const { value: info } = (await placeOf(session, ctx)).info;
		if (!info.present || info.parent === null)
			throw invalid("args", "bots: that chat is not there", { message: messages.message("gone") });
		return info.parent;
	};
	/** `parent`, where the chat's place is the bot's project already; also one a try moved it to and never stored. */
	const homeAlready = async (bot: string, parent: WorkspaceId, ctx: Asker): Promise<WorkspaceId | undefined> => {
		const known = store.homes.value.find(({ project }) => project === parent);
		if (known !== undefined) return known.bot === bot ? parent : undefined;
		const root = await findRoot(ctx);
		if (root === undefined || root === parent) return undefined;
		return (await childrenOf(root, ctx)).some(({ workspace }) => workspace === parent) ? parent : undefined;
	};
	const lossesOf = async (bot: string, session: SessionId, parent: WorkspaceId, ctx: Asker): Promise<Losses> => {
		const none = { names: [], unseen: 0 };
		if ((await homeAlready(bot, parent, ctx)) !== undefined) return none;
		const to = (await findRoot(ctx)) ?? (await things.pi({}, ctx));
		if (to === parent) return none;
		const { report } = await ctx.get(MovePreview, { parent, workspace: session, to });
		const { things: lost, unseenThings, parties, unseenParties } = report.value;
		const names = [...lost, ...parties].map(({ name }) => name).filter((name) => name !== "");
		const unseen = lost.length + parties.length + unseenThings + unseenParties - names.length;
		return { names: [...new Set(names)], unseen };
	};

	return {
		homes: store.homes,
		/** The project of a new bot, for its chat; `settle` once that is made. */
		forNew: (bot: string, name: string, ctx: Asker) => inTurn(() => makeHome(bot, name, ctx)),
		settle: async (bot: string, project: WorkspaceId, session: SessionId, ctx: Asker) => {
			await letIn(project, session, ctx);
			await store.setHome({ bot, project }, ctx);
		},
		/** What the chat `session` would lose by moving into a project of its own; nothing is made or stored for it. */
		losses: async (bot: string, session: SessionId, ctx: Asker): Promise<Losses> =>
			lossesOf(bot, session, await parentOf(session, ctx), ctx),
		/** Moves the chat `session` of `bot` into its project; where it would lose something, only `anyway`. */
		move: (bot: string, session: SessionId, anyway: boolean, ctx: Asker): Promise<ToProject> =>
			inTurn(async () => {
				const parent = await parentOf(session, ctx);
				let project = await homeAlready(bot, parent, ctx);
				if (project === undefined) {
					const lost = anyway ? undefined : await lossesOf(bot, session, parent, ctx);
					if (lost !== undefined && lost.names.length + lost.unseen > 0) return { kind: "loses", ...lost };
					const { value: info } = (await placeOf(session, ctx)).info;
					const move = withTicks(await placeOf(parent, ctx), "move");
					if (move === undefined || !info.present)
						throw forbidden("bots: you may not move that chat", { message: messages.message("notMovable") });
					project = await makeHome(bot, info.name, ctx);
					await move.moveWorkspace({ workspace: session, to: project }, ctx);
				}
				await letIn(project, session, ctx);
				await store.setHome({ bot, project }, ctx);
				return { kind: "moved", project };
			}),
	};
}
