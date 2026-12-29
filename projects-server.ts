// The bots' projects: a top-level project "Bots", in it one for each bot, whose folder is the bot's memory. In that live
// the bot's main chat and its threads.
//
// All of it is made and moved as the person who asks, so their own rights decide. What a chat would lose by moving is read
// before anything is made or stored: a new project has nothing of its own, so the way to it takes the same as the way to
// the place it will be in.
import { realpath } from "node:fs/promises";
import {
	arr,
	type ChildRow,
	type Ctx,
	type FacetHost,
	forbidden,
	invalid,
	type KindName,
	MovePreview,
	method,
	NO_THING,
	nul,
	obj,
	type PiRoamPrincipal,
	type Reference,
	type Self,
	type SessionId,
	ShareList,
	str,
	ThingKindsView,
	ThingsList,
	union,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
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
	/** `planned`: made for a bot whose chat is not known to be there yet, so a try that was cut off is gone on with. */
	schema: obj({ root: union([WorkspaceId, nul()]), homes: arr(Home), planned: arr(Home) }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ root: null, homes: [], planned: [] }),
});

/** Where the bots live. Server only; it checks no caller. */
export const ProjectStore = botsPlugin.local("project-store", {
	version: 1,
	params: {},
	members: {
		root: union([WorkspaceId, nul()]),
		homes: arr(Home),
		planned: arr(Home),
		setRoot: method(obj({ root: WorkspaceId })),
		plan: method(Home),
		setHome: method(Home),
	},
});

export function serveProjects(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ProjectStore, (_params, self) => {
		const stored = self.document(Stored);
		return {
			root: self.derive([stored], ([{ root }]) => root),
			homes: self.derive([stored], ([{ homes }]) => homes),
			planned: self.derive([stored], ([{ planned }]) => planned),
			setRoot: async ({ root }, ctx) => {
				await stored.change((draft) => {
					draft.root = root;
				}, ctx);
				return null;
			},
			plan: async (home, ctx) => {
				await stored.change((draft) => {
					draft.planned = [...draft.planned.filter(({ bot }) => bot !== home.bot), home];
				}, ctx);
				return null;
			},
			setHome: async (home, ctx) => {
				await stored.change((draft) => {
					draft.homes = [...draft.homes.filter(({ bot }) => bot !== home.bot), home];
					draft.planned = draft.planned.filter(({ bot }) => bot !== home.bot);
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

const isWithin = (lost: Losses, accepted: Losses): boolean =>
	lost.names.every((name) => accepted.names.includes(name)) &&
	lost.unseen <= accepted.unseen &&
	lost.uses <= accepted.uses;

/** Whether two paths are one folder; one that is not there is none. */
async function sameFolder(a: string, b: string): Promise<boolean> {
	const [one, two] = await Promise.all([a, b].map((path) => realpath(path).catch(() => undefined)));
	return one !== undefined && one === two;
}

export function projects(self: Self<PiRoamPrincipal>) {
	const store = self.get(ProjectStore, {});
	const things = self.get(Things, {});
	const runtime = self.registry(ServerRuntime);
	const asServer = <T>(act: (root: Asker) => Promise<T>, ctx: Asker): Promise<T> => runtime.value.host.root(act, ctx);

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
		for (const { bot: of, project } of [...store.homes.value, ...store.planned.value])
			if (of === bot && (await isLive(project, ctx))) return project;
		const folder = memoryOf(bot);
		// One that works in the bot's memory and has nothing in it is left from a try that was cut off before it was stored.
		let project: WorkspaceId | undefined;
		for (const { kind, workspace } of await childrenOf(root, ctx))
			if (
				kind === Project.name &&
				(await childrenOf(workspace, ctx)).length === 0 &&
				(await worksIn(workspace, folder, ctx))
			)
				project = workspace;
		project ??= await makeProject(root, name, folder, ctx);
		await store.plan({ bot, project }, ctx);
		return project;
	};
	/** Whether what is made in project `workspace` starts in `folder`. */
	const worksIn = async (workspace: WorkspaceId, folder: string, ctx: Asker): Promise<boolean> => {
		const [defaults] = await thingsAt(workspace, SessionDefaultsKind.name, "here", ctx);
		if (defaults === undefined) return false;
		const held = await ctx.get(SessionDefaultsKind.contract, { workspace, thing: defaults.thing as never });
		const location = held.defaults?.value.location;
		return location?.kind === "folder" && (await sameFolder(location.location.folder, folder));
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
	const homeAlready = (bot: string, parent: WorkspaceId): WorkspaceId | undefined =>
		[...store.homes.value, ...store.planned.value].some((home) => home.bot === bot && home.project === parent)
			? parent
			: undefined;
	/** What of `place`'s things and those from above `workspace` gets: `from` as Pi Roam's own list has it. */
	const thingsAt = async (workspace: WorkspaceId, kind: KindName | "", from: "" | "here" | "above", ctx: Asker) => {
		const { list } = await ctx.get(ThingsList, { workspace, kind: kind as KindName, from });
		return (await until(list, () => true, ctx))!.rows.filter(({ available }) => available);
	};
	const sharedWith = async (workspace: WorkspaceId, ctx: Asker) =>
		(await until((await ctx.get(ShareList, { workspace, thing: NO_THING })).list, () => true, ctx))!.rows;
	const lossesOf = async (bot: string, session: SessionId, parent: WorkspaceId, ctx: Asker): Promise<Losses> => {
		if (homeAlready(bot, parent) !== undefined) return { names: [], unseen: 0, uses: 0 };
		const to = (await findRoot(ctx)) ?? (await things.pi({}, ctx));
		const names = new Set<string>();
		let unseen = 0;
		let uses = 0;
		const lose = (name: string) => {
			if (name === "") unseen += 1;
			else names.add(name);
		};
		// Its own project is Private: of the roles from above only Admin gets there.
		const admins = new Set(
			(await sharedWith(to, ctx)).flatMap((row) => (row.role === "admin" ? [row.partyKey] : [])),
		);
		for (const { party, partyKey, name, from, owner } of await sharedWith(session, ctx)) {
			const itself = party.kind === "agent" && party.session === session;
			if (from !== null && !owner && !itself && !admins.has(partyKey)) lose(name);
		}
		if (to !== parent) {
			// A thing that another of its kind takes the place of is lost too; Pi Roam's report leaves it out. The server
			// sees every thing: what this person may not see is counted.
			const there = new Set((await asServer((root) => thingsAt(to, "", "", root), ctx)).map(({ thing }) => thing));
			const seen = new Set((await thingsAt(session, "", "above", ctx)).map(({ thing }) => thing));
			const { kinds } = await ctx.get(ThingKindsView, {});
			for (const { thing, kind, name } of await asServer((root) => thingsAt(session, "", "above", root), ctx)) {
				// What is only for sessions made below a place does nothing for the chat itself.
				if (there.has(thing) || kinds.value[kind]?.appliesOnlyBelow === true) continue;
				lose(seen.has(thing) ? name : "");
			}
			const { report } = await ctx.get(MovePreview, { parent, workspace: session, to });
			uses = report.value.groupUses.roles + report.value.groupUses.invites;
		}
		return { names: [...names], unseen, uses };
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
		/** Moves the chat `session` of `bot` into its project; where it would lose more than `accepts`, it says so instead. */
		move: (bot: string, session: SessionId, accepts: Losses | null, ctx: Asker): Promise<ToProject> =>
			inTurn(async () => {
				const parent = await parentOf(session, ctx);
				let project = homeAlready(bot, parent);
				if (project === undefined) {
					const lost = await lossesOf(bot, session, parent, ctx);
					if (!isWithin(lost, accepts ?? { names: [], unseen: 0, uses: 0 })) return { kind: "loses", ...lost };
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
