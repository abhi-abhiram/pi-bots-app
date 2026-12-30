// A test Pi with the plugin, its sessions on real workers, each bot with a model of its own that answers from a script.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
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
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, TEST_MODEL_PROVIDER, testModelProvider, testServer } from "@earendil-works/pi-roam/v1/testing";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { BotStore } from "../bot-store.ts";
import { Copies } from "../copies-contract.ts";
import { makeFolder } from "../folder.ts";
import { botsRepository } from "./bots-folder.ts";
import { pluginCopy } from "./plugin-copy.ts";

type Root = Ctx<PiRoamPrincipal>;

export async function botsWorld() {
	const repository = await botsRepository();
	const copy = await pluginCopy();
	let server = await testServer({ plugins: [copy, TEST_MODEL_PROVIDER], idleMs: 60_000 }, context);
	const by = await owner(server, context);
	const as = <T>(principal: PiRoamPrincipal, act: (ctx: Root) => Promise<T>): Promise<T> =>
		server.host.root(act, context, { principal });
	const asServer = <T>(act: (ctx: Root) => Promise<T>): Promise<T> => server.host.root(act, context);
	const pi = await asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
	/** Without a script it has no model, and fails. */
	const session = async (
		name: string,
		script: readonly string[] | null,
		{ place = pi, shared = false }: { place?: WorkspaceId; shared?: boolean } = {},
	): Promise<SessionId> => {
		const args = { workspace: pi, by, script: script ?? [], name: uuidv7() };
		const provider = await testModelProvider(server, args, context);
		const model = script === null ? null : ({ provider, model: "faux-1" as ModelId, thinking: "off" } as const);
		return asServer(async (ctx) => {
			const args = {
				workspace: place,
				name,
				input: { model, shared },
				by: { kind: "person", person: by.person },
			} as const;
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
		});
	};
	const project = (name: string): Promise<WorkspaceId> =>
		asServer(async (ctx) => {
			const args = {
				workspace: pi,
				name,
				input: { folder: repository },
				by: { kind: "person", person: by.person },
			} as const;
			return (await makeWorkspace(await ctx.get(Things, {}), Project, args as never, ctx)).workspace;
		});
	const giveAdmin = (workspace: WorkspaceId, session: SessionId) =>
		as(by, async (ctx) => {
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
			await share.setRole({ party: { kind: "agent", session }, role: "admin" }, ctx);
		});
	/** The names of what is in `workspace`. */
	const names = (workspace: WorkspaceId) =>
		as(by, async (ctx) => {
			const { children } = await ctx.get(Workspace, { workspace });
			return (await until(children, () => true, ctx))!.rows.map(({ name }) => name);
		});
	/** A bot; its chat and each of its copies answer `script`, the last one repeating. */
	const bot = async (name: string, script: readonly string[] | null) => {
		const id = name.toLowerCase();
		await makeFolder(id, name);
		const chat = await session(name, script);
		await asServer(async (ctx) => (await ctx.get(BotStore, {})).set({ id, session: chat }, ctx));
		return { id, session: chat };
	};
	const ask = (bot: string, chat: SessionId, task: string, id: string = uuidv7(), who: PiRoamPrincipal = by) =>
		as(who, async (ctx) => {
			await (await ctx.get(Copies, {})).start({ id, bot, task, chat, conversation: ROOT_MAIN }, ctx);
			return id;
		});
	const copies = () => as(by, async (ctx) => (await ctx.get(Copies, {})).copies.value);
	const eventually = async (what: string, holds: () => Promise<boolean>, seconds = 40) => {
		for (let tries = 0; tries < seconds * 10; tries++) {
			if (await holds()) return;
			await new Promise((settled) => setTimeout(settled, 100));
		}
		assert.fail(`never: ${what}; ${JSON.stringify(await copies())}`);
	};
	/** Waits until copy `id` is in `state`, and gives its session. */
	const reaches = async (id: string, state: string): Promise<SessionId> => {
		let session: SessionId | null | undefined;
		await eventually(`${id} ${state}`, async () => {
			const found = (await copies()).find((each) => each.id === id);
			session = found?.session;
			return found?.state === state;
		});
		return session!;
	};
	const entries = (session: SessionId): Promise<EntryRecord[]> =>
		as(by, async (ctx) => {
			const chat = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "read")!;
			return (await chat.entries({ limit: 100, order: "ascending" }, ctx)).items as unknown as EntryRecord[];
		});
	const say = (session: SessionId, text: string) =>
		as(by, async (ctx) => {
			const chat = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "send")!;
			await chat.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
		});
	const stop = (session: SessionId) =>
		as(by, async (ctx) => {
			const chat = withTicks(await ctx.get(AgentConversation, { session, conversation: ROOT_MAIN }), "stop")!;
			await chat.abort(ctx);
		});
	const archived = (workspace: WorkspaceId) =>
		asServer(async (ctx) =>
			(await (await ctx.get(Things, {})).archivedOf({ workspaces: [workspace] }, ctx)).some((each) => each.archived),
		);
	const archive = (workspace: WorkspaceId, archived: boolean) =>
		as(by, async (ctx) => {
			const move = withTicks(await ctx.get(Workspace, { workspace: pi }), "move")!;
			await move.archiveWorkspace({ workspace, archived }, ctx);
		});
	return {
		repository,
		by,
		as,
		asServer,
		session,
		project,
		giveAdmin,
		names,
		bot,
		ask,
		copies,
		eventually,
		reaches,
		entries,
		say,
		stop,
		archived,
		archive,
		get server() {
			return server;
		},
		restart: async () => {
			server = await server.restart(context);
		},
		close: async () => {
			await server.close(context);
			await rm(copy, { recursive: true, force: true });
			await rm(repository, { recursive: true, force: true });
		},
	};
}
export type BotsWorld = Awaited<ReturnType<typeof botsWorld>>;
