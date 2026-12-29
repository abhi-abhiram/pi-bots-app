// A test Pi for threads that are sessions: the person's place `Me` with a project, and a project of bots beside it. Its
// sessions run on real workers, each with a model of its own that answers from a script.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Rung,
	type SessionId,
	ShareList,
	sessionOf,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	owner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";

let logins = 0;
type Root = Ctx<PiRoamPrincipal>;

export async function testWorld(plugins: readonly string[] = []) {
	const folder = await mkdtemp(join(tmpdir(), "bots-world-"));
	let server: TestServer = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER], idleMs: 60_000 }, context);
	const by: PagePerson = await owner(server, context);
	const as = <T>(principal: PiRoamPrincipal, act: (ctx: Root) => Promise<T>): Promise<T> =>
		server.host.root(act, context, { principal });
	const asServer = <T>(act: (ctx: Root) => Promise<T>): Promise<T> => server.host.root(act, context);
	const agentsOf = (session: WorkspaceId): PiRoamPrincipal => ({ kind: "worker", session: sessionOf(session) });
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	const maker = { kind: "person", person: by.person } as const;

	const project = (parent: WorkspaceId, name: string, at = folder) =>
		asServer(async (ctx) => {
			const input = { folder: at } as never;
			const args = { workspace: parent, name, input, by: maker };
			return (await makeWorkspace(await ctx.get(Things, {}), Project, args, ctx)).workspace;
		});
	/** A model that answers `script` in turn; `run` in it is a script the agent runs. */
	const model = async (workspace: WorkspaceId, script: readonly string[], name = `Login ${++logins}`) => {
		const provider = await testModelProvider(server, { workspace, by, script, name }, context);
		return { provider, model: "faux-1" as ModelId, thinking: "off" as const };
	};
	const session = async (place: WorkspaceId, name: string, script: readonly string[], shared = true) => {
		const chosen = await model(place, script);
		return asServer(async (ctx) => {
			const input = { model: chosen, shared } as never;
			const args = { workspace: place, name, input, by: maker };
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
		});
	};
	const say = (to: SessionId, text: string, person: PagePerson = by) =>
		as(person, async (ctx) => {
			const chat = withTicks(await ctx.get(AgentConversation, { session: to, conversation: ROOT_MAIN }), "send");
			assert.ok(chat, "may not send there");
			await chat.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
		});
	const answers = (session: SessionId) =>
		asServer(async (ctx) => (await ctx.get(SessionControl, { session })).answer({ entries: 100 }, ctx));
	const entries = (session: SessionId): Promise<EntryRecord[]> =>
		as(by, async (ctx) => {
			const chat = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "read")!;
			return (await chat.entries({ limit: 100, order: "ascending" }, ctx)).items as unknown as EntryRecord[];
		});
	const eventually = async (what: string, holds: () => Promise<boolean>, seconds = 40) => {
		for (let tries = 0; tries < seconds * 10; tries++) {
			if (await holds()) return;
			await new Promise((settled) => setTimeout(settled, 100));
		}
		assert.fail(`never: ${what}`);
	};
	/** Waits for answer number `count` of `session`, and gives all it said. */
	const answered = async (session: SessionId, count = 1) => {
		await eventually(`answer ${count}`, async () => {
			const { state, answers: all } = await answers(session);
			return state === "idle" && all.length >= count;
		});
		return JSON.stringify(await entries(session));
	};
	const setRole = (workspace: WorkspaceId, session: SessionId, role: Rung | "none", who: PiRoamPrincipal = by) =>
		as(who, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share");
			if (share === undefined) throw new Error("no Share there");
			await share.setRole({ party: { kind: "agent", session }, role }, ctx);
		});
	const unsetRole = (workspace: WorkspaceId, session: SessionId, who: PiRoamPrincipal = by) =>
		as(who, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share");
			if (share === undefined) throw new Error("no Share there");
			await share.unsetRole({ party: { kind: "agent", session } }, ctx);
		});
	/** The role the agents of `session` have at `workspace`. */
	const roleOf = (workspace: WorkspaceId, session: SessionId) =>
		as(by, async (ctx) => {
			const { list } = await ctx.get(ShareList, { workspace, thing: "" as never });
			const rows = (await until(list, () => true, ctx))!.rows;
			return rows.find(({ party }) => party.kind === "agent" && party.session === session)?.role;
		});
	const info = (workspace: WorkspaceId) =>
		as(by, async (ctx) => {
			const { info } = await ctx.get(Workspace, { workspace });
			assert.ok(info.value.present);
			return info.value;
		});
	const children = (workspace: WorkspaceId) =>
		as(by, async (ctx) => {
			const place = await ctx.get(Workspace, { workspace });
			return [...(await until(place.children, () => true, ctx))!.rows];
		});
	const archive = (parent: WorkspaceId, workspace: WorkspaceId, archived: boolean) =>
		as(by, async (ctx) => {
			const move = withTicks(await ctx.get(Workspace, { workspace: parent }), "move")!;
			await move.archiveWorkspace({ workspace, archived }, ctx);
		});
	return {
		get server() {
			return server;
		},
		restart: async () => {
			server = await server.restart(context);
		},
		by,
		pi,
		folder,
		as,
		asServer,
		agentsOf,
		project,
		model,
		session,
		say,
		answers,
		answered,
		entries,
		eventually,
		setRole,
		unsetRole,
		roleOf,
		info,
		children,
		archive,
		close: async () => {
			await server.close(context);
			await rm(folder, { recursive: true, force: true });
		},
	};
}
export type World = Awaited<ReturnType<typeof testWorld>>;

/** An answer in a model's script that runs `code`. */
export const run = (code: string): string => callAnswer("codemode", { code });
