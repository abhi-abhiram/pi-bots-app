// A bot's copies on the server: starting one, noticing that it ended, putting its result in the chat, closing it.
//
// Every step is kept in the store and can be done again, so a restart goes on where it was. No agent waits for another:
// a routine looks at the facts Pi Roam keeps of each session, which are in the server's memory, while a copy is under
// way, and rests otherwise.
//
// A copy is done only when it handed in a result with its tool. A run that ended without one, whatever it said, leaves
// the session open: it asked something, failed or was stopped.
import {
	allow,
	type Ctx,
	constant,
	contribute,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	sessionOf,
	sleep,
	str,
	ThingsList,
	until,
	Workspace,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	admitOwner,
	callerKey,
	makeWorkspace,
	OneThing,
	ServerRuntime,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl, type SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BotStore } from "./bot-store.ts";
import { Copies, CopyEntry, CopyNoteEntry, CopyResultEntry, CopySide, CopyWork } from "./copies-contract.ts";
import { type CopyRow, CopyStore, isLive, serveCopyStore } from "./copies-store.ts";
import { memoryOf } from "./folder.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { oneLine } from "./threads-contract.ts";

type Root = Ctx<PiRoamPrincipal>;

const LOOK_MS = 1_000;
/** The longest a step may take: a worker may not start. */
const STEP_MS = 60_000;
const TRIES = 3;
/** After a step failed; a start is given up after `TRIES`, a result is never. */
const RETRY_MS = 5_000;
/** How long a copy must be quiet before it counts as asking: a helper's report may start it again at once. */
const SETTLE_MS = 3_000;
/** The same for a run that ended without a word, which leaves no time of an answer. */
const SILENT_MS = 30_000;

/** Starts a copy for whoever the caller decided may; for this plugin's server code, whatever makes it start. */
export const CopyStarter = botsPlugin.local("copy-starter", {
	version: 1,
	params: {},
	members: {
		/** `id` is one start: asked again, nothing more happens. The result goes to `conversation` of `chat`. */
		start: method(
			obj({
				id: str(),
				bot: str(),
				task: str(),
				chat: SessionId,
				conversation: ConversationKey,
				person: PersonId,
				personName: str(),
			}),
		),
	},
});

const gone = () => invalid("args", "bots: no such bot", { message: messages.message("gone") });

/** The name of `session`, as the server; none once it is archived or removed. */
async function nameOf(session: SessionId, root: Root): Promise<string | undefined> {
	const [found] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
	if (found?.archived !== false) return undefined;
	const { info } = await root.get(Workspace, { workspace: session });
	return info.value.present ? info.value.name : undefined;
}

/** The model the main conversation of `session` uses. */
async function modelOf(session: SessionId, root: Root): Promise<ModelChoice | null> {
	const { list } = await root.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const thing = (await until(list, () => true, root))!.rows[0]?.thing;
	if (thing === undefined) return null;
	const agent = await root.get(AgentKind.contract, { workspace: session, thing: thing as never });
	const own = (await until(agent.settings, () => true, root))!.rows;
	return own.find(({ conversation }) => conversation === agent.main.value)?.model ?? agent.model.value;
}

export function serveCopies(host: FacetHost<PiRoamPrincipal>): void {
	serveCopyStore(host);
	host.serve(CopyStarter, (_params, self) => {
		const store = self.get(CopyStore, {});
		const { bots } = self.get(BotStore, {});
		const runtime = self.registry(ServerRuntime);
		return {
			start: ({ id, bot, task: typed, chat, conversation, person, personName }, ctx) =>
				runtime.value.host.root(async (root) => {
					const known = bots.value.find((each) => each.id === bot);
					const name = known === undefined ? undefined : await nameOf(known.session, root);
					if (name === undefined) throw gone();
					if (store.copies.value.some(({ session }) => session === chat))
						throw invalid("args", "bots: a copy starts no copy", { message: messages.message("noCopyOfCopy") });
					const task = typed.trim();
					if (task === "") throw invalid("args", "bots: an empty task");
					const title = oneLine(task, 60);
					// This first: cut off in between, the next try writes no second one.
					await (await root.get(CopySide, { session: chat })).write(
						{
							request: `copy:${id}`,
							conversation,
							kind: CopyEntry.kind,
							data: { id, name, title, task },
							text: `The person gave ${name}, a bot of theirs, this task. A copy of it works on that in a session of its own. Don't do it here, and don't answer this.\n\n${task}`,
						},
						root,
					);
					return store.add({ id, bot, name, title, task, chat, conversation, person, personName }, root);
				}, ctx),
		};
	});
	host.serve(
		Copies,
		(_params, principal, _admitted, self) => {
			const store = self.get(CopyStore, {});
			const starter = self.get(CopyStarter, {});
			const runtime = self.registry(ServerRuntime);
			return {
				copies: self.derive([store.copies], ([rows]) =>
					rows.map(({ id, name, title, state, session, chat, conversation }) => ({
						id,
						name,
						title,
						state,
						session,
						chat,
						conversation,
					})),
				),
				atOnce: store.atOnce,
				start: async (asked, ctx) => {
					if (principal.kind !== "person") throw forbidden("bots: people only");
					const access = await runtime.value.host.root(
						async (root) =>
							(await root.get(SessionAccess, { session: asked.chat, callerKey: callerKey(principal) })).answer
								.value,
						ctx,
					);
					if (access?.ticks.includes("send") !== true) throw forbidden("bots: not yours to do in this chat");
					return starter.start({ ...asked, person: principal.person, personName: principal.name }, ctx);
				},
				result: async ({ id }) => store.copies.value.find((row) => row.id === id)?.result ?? "",
				setAtOnce: ({ atOnce }, ctx) => store.setAtOnce({ atOnce }, ctx),
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		CopyWork,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(CopyStore, {});
			const copy = self.derive([store.copies], ([rows]) => rows.some((row) => row.session === session));
			return {
				copy,
				finish: ({ result, remember = "" }, ctx) => {
					if (!copy.value) throw forbidden("bots: only a bot's copy hands in a result");
					return store.finish({ session, result, remember }, ctx);
				},
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session
						? allow({})
						: deny("bots: the copy's own worker only"),
				),
		},
	);
	contribute(host, botsPlugin.id("copies-routine"), (self) => {
		const store = self.get(CopyStore, {});
		const { bots } = self.get(BotStore, {});
		const things = self.get(Things, {});
		const device = self.get(OneThing, { kind: ThisDevice.name });
		const runtime = self.registry(ServerRuntime);

		/** Makes the copy's session beside the bot's chat, and gives it the task. */
		const start = async (row: CopyRow, root: Root): Promise<void> => {
			const bot = bots.value.find(({ id }) => id === row.bot);
			if (bot === undefined || (await nameOf(bot.session, root)) === undefined) {
				await store.change({ id: row.id, state: "closed" }, root);
				return;
			}
			let { session } = row;
			if (session === null) {
				const { info } = await root.get(Workspace, { workspace: bot.session });
				if (!info.value.present || info.value.parent === null) throw gone();
				const made = await makeWorkspace(
					things,
					SessionWorkspace,
					{
						workspace: info.value.parent,
						name: `${row.name}: ${row.title}`,
						input: {
							model: await modelOf(bot.session, root),
							shared: false,
							// This device's one thing is a machine.
							location: {
								kind: "folder",
								location: { machine: device.thing.value as MachineId, folder: memoryOf(row.bot) },
							},
						},
						by: { kind: "person", person: row.person },
					},
					root,
				);
				session = sessionOf(made.workspace);
				// Cut off right before this, the next try makes another, and the empty one stays.
				await store.change({ id: row.id, session }, root);
			}
			await (await root.get(CopySide, { session })).ready({}, root);
			await (await root.get(SessionControl, { session })).send(
				{
					text: row.task,
					author: { kind: "person", person: row.person, name: row.personName },
					requestId: row.id,
				},
				root,
			);
			await store.change({ id: row.id, state: "working" }, root);
		};

		/** Puts the result in the chat it was asked in, tells the bot what to remember, and closes the session. */
		const deliver = async (row: CopyRow, open: boolean, root: Root): Promise<void> => {
			const { id, name, title, result, remember, handed, session } = row;
			const bot = bots.value.find((each) => each.id === row.bot)?.session;
			if ((await nameOf(row.chat, root)) === undefined) {
				// Nowhere to put it: the session stays open, with the result in it.
				await store.change({ id, state: "closed", delivered: handed }, root);
				return;
			}
			const note = remember === "" ? "" : `\n\nWorth remembering, it says: ${remember}`;
			const own = bot === row.chat;
			await (await root.get(CopySide, { session: row.chat })).write(
				{
					request: `result:${id}:${handed}`,
					conversation: row.conversation,
					kind: CopyResultEntry.kind,
					data: { id, name, title, result },
					text: `A copy of ${name} finished “${title}”. The person sees its result here. For your information; don't answer this.\n\n<result>\n${result}\n</result>${own ? `${note}${note === "" ? "" : "\nSave it to your memory with your next answer."}` : ""}`,
				},
				root,
			);
			if (remember !== "" && !own && bot !== undefined && (await nameOf(bot, root)) !== undefined)
				await (await root.get(CopySide, { session: bot })).write(
					{
						request: `note:${id}:${handed}`,
						kind: CopyNoteEntry.kind,
						data: { title, note: remember },
						text: `A copy of you finished “${title}” in another chat. For your information; don't answer this.${note}\nSave it to your memory with your next answer.`,
					},
					root,
				);
			if (open && session !== null) {
				const { info } = await root.get(Workspace, { workspace: session });
				const parent = info.value.present ? info.value.parent : null;
				if (parent !== null)
					await withTicks(await root.get(Workspace, { workspace: parent }), "move")!.archiveWorkspace(
						{ workspace: session, archived: true },
						root,
					);
			}
			await store.change({ id, state: "done", delivered: handed }, root);
		};

		/** Since when each copy has been quiet, as this routine saw it. */
		const quiet = new Map<string, number>();

		const look = async (row: CopyRow, root: Root): Promise<void> => {
			const { id, state, session, seen, handed, delivered } = row;
			if (state === "starting" || session === null) return start(row, root);
			const [facts] = await things.factsOf({ rows: [session] }, root);
			if (facts?.attention === "working") {
				quiet.delete(id);
				if (state !== "working") await store.change({ id, state: "working" }, root);
				return;
			}
			if (handed > delivered) return deliver(row, facts !== undefined, root);
			// Archived by a person.
			if (facts === undefined) {
				await store.change({ id, state: "closed" }, root);
				return;
			}
			const since = quiet.get(id) ?? Date.now();
			quiet.set(id, since);
			const still = Date.now() - since;
			const { run, answeredAt } = (facts.summary ?? { run: "idle", answeredAt: 0 }) as SessionSummary;
			if (facts.attention === "failed") {
				if (state !== "failed") await store.change({ id, state: "failed" }, root);
			} else if (run === "stopped") {
				if (state !== "stopped") await store.change({ id, state: "stopped", seen: answeredAt }, root);
			} else if ((answeredAt > seen && still >= SETTLE_MS) || (state === "working" && still >= SILENT_MS))
				await store.change({ id, state: "asks", seen: answeredAt }, root);
		};

		self.onLive(async (ctx) => {
			const under = new Set<string>();
			const failures = new Map<string, number>();
			const retryAt = new Map<string, number>();
			const step = async (row: CopyRow): Promise<void> => {
				under.add(row.id);
				try {
					await runtime.value.host.root(
						(root) => look(row, root),
						withAbortSignal(AbortSignal.timeout(STEP_MS), ctx),
					);
					failures.delete(row.id);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					const count = (failures.get(row.id) ?? 0) + 1;
					failures.set(row.id, count);
					retryAt.set(row.id, Date.now() + RETRY_MS * count);
					if (count === TRIES) {
						reportError(`bots: a copy of ${row.name} is stuck`, error, ctx);
						if (row.state === "starting") await store.change({ id: row.id, state: "failed" }, ctx);
					}
				} finally {
					under.delete(row.id);
				}
			};
			for (;;) {
				await until(store.copies, (rows) => rows.some(isLive), ctx);
				const rows = store.copies.value.filter(isLive);
				let free =
					store.atOnce.value - rows.filter(({ state }) => state === "starting" || state === "working").length;
				for (const row of rows) {
					if (under.has(row.id) || (retryAt.get(row.id) ?? 0) > Date.now()) continue;
					if (row.state === "waiting") {
						if (free <= 0) continue;
						free--;
						await store.change({ id: row.id, state: "starting" }, ctx);
						void step({ ...row, state: "starting" });
					} else void step(row);
				}
				await sleep(LOOK_MS, ctx);
			}
		});
	});
}
