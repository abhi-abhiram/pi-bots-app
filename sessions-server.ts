// A bot's threads as sessions, on the server.
//
// What needs a right is done as whoever asked: the owner on the page, or the bot's own agents on their worker. The server
// acts as itself only to put words into the bot's chat and its thread, which Pi Roam lets server code do.
//
// A start is stored before anything is made, so it shows at once and can be gone on with after a stop at any moment. Each
// step knows whether it was done: the session by the stored id or, stored too late, by its name; its first message and its
// card by the start's key.
import {
	allow,
	arr,
	bool,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	forbidden,
	int,
	invalid,
	method,
	NO_KIND,
	NO_THING,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	type Reference,
	type Self,
	SessionId,
	ShareList,
	type Static,
	sessionOf,
	str,
	ThingsList,
	union,
	until,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { copyRoles, Given, lower, Missing, ownRows, type Parties, type Reads, takeBack } from "./access.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { ProjectStore } from "./projects-server.ts";
import {
	BotThreads,
	BotWork,
	ChatSide,
	Held,
	LINE_MAX,
	type Started,
	THREAD_INTRO,
	ThreadAskEntry,
	ThreadCardEntry,
	ThreadLineEntry,
} from "./sessions-contract.ts";
import { type FromChat, FromChatEntry, oneLine, quoted } from "./threads-contract.ts";

type Asker = Ctx<PiRoamPrincipal>;

const Row = obj({
	/** The bot's id, and its main chat when this started. */
	bot: str(),
	chat: SessionId,
	/** One start: asked again, it goes on where it was cut off. */
	request: str(),
	/** Its name, no other thread's of the bot. */
	title: str(),
	/** What it was asked; emptied once it started. */
	text: str(),
	/** Who started it: a person, `name` theirs then, or `null` for the bot. */
	person: union([PersonId, nul()]),
	name: str(),
	/** Whether a topic moves with it: the bot's chat, which has the messages, goes on with such a start. */
	moves: bool(),
	at: int({ min: 0 }),
	session: union([SessionId, nul()]),
	done: bool(),
	/** The roles it was given, those it was not, and why it waits, if it does. */
	given: arr(Given),
	missing: arr(Missing),
	held: Held,
	/** How often the plugin changed its access. */
	changes: int({ min: 0 }),
});
type Row = Static<typeof Row>;

const Stored = botsPlugin.document("bot-threads", {
	version: 1,
	schema: obj({ threads: arr(Row) }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ threads: [] }),
});

/** Every thread that is a session. Server only; it checks no caller. */
export const ThreadStore = botsPlugin.local("thread-store", {
	version: 1,
	params: {},
	members: {
		threads: arr(Row),
		/** Stores a start, its title made unique among the bot's; the one that is there for a request asked before. */
		add: method(Row, Row),
		change: method(obj({ request: str(), session: SessionId, done: bool() })),
		setAccess: method(obj({ request: str(), given: arr(Given), missing: opt(arr(Missing)), held: Held })),
		/** Forgets a start that came to nothing. */
		drop: method(obj({ request: str() })),
	},
});

function askText(text: string, from: FromChat | null): string {
	const background =
		from === null
			? ""
			: `\n\nBackground: the last messages of the main chat, from before this thread was started. They are not your task; use them only to understand it.\n\n<background>\n${quoted(from.messages)}\n</background>`;
	return `${THREAD_INTRO}${background}\n\n${text}`;
}

const gone = () => invalid("args", "bots: no such start", { message: messages.message("gone") });
/** How often, and how long apart, the chat of a start that came to nothing is asked to go. */
const REMOVE_TRIES = 20;
const REMOVE_RETRY_MS = 500;

/** What changes a thread's access, or looks whether it must, goes one at a time for each thread. */
const turns = new Map<SessionId, Promise<unknown>>();
function inTurn<T>(thread: SessionId, act: () => Promise<T>): Promise<T> {
	const mine = (turns.get(thread) ?? Promise.resolve()).then(act, act);
	const done = mine.finally(() => {
		if (turns.get(thread) === done) turns.delete(thread);
	});
	done.catch(() => undefined);
	turns.set(thread, done);
	return mine;
}
type Moved = { readonly parts: readonly unknown[]; readonly from: unknown; readonly task: string | undefined };
const textPart = (text: string) => [{ type: "text", text }];

/** The starts under way on this server, by request: asked for again meanwhile, one is waited for. */
const underWay = new Map<string, Promise<Started>>();

export type Bot = { readonly id: string; readonly session: SessionId };

function threads(self: Self<PiRoamPrincipal>) {
	const store = self.get(ThreadStore, {});
	const { homes } = self.get(ProjectStore, {});
	const things = self.get(Things, {});
	const runtime = self.registry(ServerRuntime);
	const asServer = <T>(act: (root: Asker) => Promise<T>, ctx: Asker): Promise<T> => runtime.value.host.root(act, ctx);
	const chatSide = <T>(
		session: SessionId,
		act: (side: Reference<typeof ChatSide>, root: Asker) => Promise<T>,
		ctx: Asker,
	) => asServer(async (root) => act(await root.get(ChatSide, { session }), root), ctx);

	const isLive = async (workspace: WorkspaceId, ctx: Asker): Promise<boolean> =>
		(await things.archivedOf({ workspaces: [workspace] }, ctx))[0]?.archived === false;
	const reads: Reads = {
		placesOf: (session, ctx) => chatSide(session, (side, root) => side.places({}, root), ctx),
		rolesAt: (workspace, thing, ctx) =>
			asServer(async (root) => {
				const { list } = await root.get(ShareList, { workspace, thing: thing ?? NO_THING });
				return (await until(list, () => true, root))!.rows;
			}, ctx),
		below: (workspace, ctx) =>
			asServer(async (root) => {
				const { children } = await root.get(Workspace, { workspace });
				return (await until(children, () => true, root))!.rows.map(({ workspace, name, leaf, presence }) => ({
					workspace,
					name,
					leaf,
					private: presence.kind === "present" && presence.access.private,
				}));
			}, ctx),
		thingsIn: (workspace, ctx) =>
			asServer(async (root) => {
				const { list } = await root.get(ThingsList, { workspace, kind: NO_KIND, from: "here" });
				return (await until(list, () => true, root))!.rows.map(({ thing }) => thing);
			}, ctx),
		isLive,
	};
	/** The parties of a thread's access; the chat is the bot's now, which may have been made again since. */
	const partiesOf = ({ bot, session }: Row, bots: readonly Bot[]): Parties | undefined => {
		const project = homes.value.find((home) => home.bot === bot)?.project;
		const chat = bots.find(({ id }) => id === bot)?.session;
		return project === undefined || chat === undefined || session === null
			? undefined
			: { chat, thread: session, project };
	};

	/** A session of this start that was made and not stored: the server stopped right between the two. */
	const leftBehind = async (project: WorkspaceId, title: string, ctx: Asker): Promise<SessionId | undefined> => {
		const { children } = await ctx.get(Workspace, { workspace: project });
		for (const { kind, name, workspace } of (await until(children, () => true, ctx))!.rows) {
			if (kind !== SessionWorkspace.name || name !== title) continue;
			const session = sessionOf(workspace);
			if (store.threads.value.some((row) => row.session === session)) continue;
			if (!(await chatSide(session, (side, root) => side.used({}, root), ctx))) return session;
		}
		return undefined;
	};

	const removed = async (project: WorkspaceId, session: SessionId, ctx: Asker): Promise<boolean> => {
		const move = withTicks(await ctx.get(Workspace, { workspace: project }), "move");
		if (move === undefined) return false;
		// Pi Roam removes none that it is still making.
		for (let tries = 0; tries < REMOVE_TRIES; tries++)
			try {
				await move.removeWorkspace({ workspace: session }, ctx);
				return true;
			} catch (error) {
				if (ctx.abortSignal?.aborted) throw error;
				await new Promise((settled) => setTimeout(settled, REMOVE_RETRY_MS));
			}
		return false;
	};
	/** Removes the chat of a start that nothing was said in, and forgets the start. */
	const undo = async ({ request, session, bot, title }: Row, ctx: Asker): Promise<void> => {
		const project = homes.value.find((home) => home.bot === bot)?.project;
		const made = session ?? (project === undefined ? undefined : await leftBehind(project, title, ctx));
		if (made === undefined || project === undefined || (await removed(project, made, ctx)))
			await store.drop({ request }, ctx);
		// It stays, empty: a thread like any other, for its person to archive.
		else await store.change({ request, session: made, done: true }, ctx);
	};
	/** Ends a start that nothing can come of any more; the thread where it is archived, as the list shows it then. */
	const ended = async (row: Row, ctx: Asker): Promise<Started | undefined> => {
		const { request, chat, session, title, moves } = row;
		const rows = await things.archivedOf({ workspaces: [chat, ...(session === null ? [] : [session])] }, ctx);
		const archived = new Map(rows.map(({ workspace, archived }) => [workspace, archived]));
		if (moves) {
			// The chat, which has the messages, ends it (`cancel`), and they stay there.
			if ((session === null || archived.get(session) === false) && archived.get(chat) === false) return undefined;
			throw invalid("args", "bots: its thread was archived or deleted meanwhile");
		}
		if (session !== null && archived.get(session) === true) {
			await store.change({ request, session, done: true }, ctx);
			return { session, title, missing: row.missing };
		}
		const deleted = session !== null && !archived.has(session);
		if (!deleted && archived.get(chat) === false) return undefined;
		if (deleted) await store.drop({ request }, ctx);
		else await undo(row, ctx);
		throw gone();
	};

	/** Goes through a start's steps, those left of it, as the caller. */
	const goOn = async (row: Row, again: boolean, moved: Moved | undefined, ctx: Asker): Promise<Started> => {
		const { bot, chat, request, title, person } = row;
		const over = again ? await ended(row, ctx) : undefined;
		if (over !== undefined) return over;
		const project = homes.value.find((home) => home.bot === bot)?.project;
		if (project === undefined) throw invalid("args", "bots: this bot has no project of its own");
		const begun = await chatSide(
			chat,
			(side, root) => side.begin({ text: moved?.task ?? (row.text || "-") }, root),
			ctx,
		);
		let session = row.session ?? (again ? ((await leftBehind(project, title, ctx)) ?? null) : null);
		if (session === null) {
			const maker = withTicks(await ctx.get(Workspace, { workspace: project }), "make");
			if (maker === undefined) throw forbidden("bots: you may make no thread in the bot's project");
			const input = { model: begun.model, shared: false };
			session = sessionOf(
				(await maker.makeWorkspace({ kind: SessionWorkspace.name, name: title, input }, ctx)).workspace,
			);
		}
		const thread = session;
		await store.change({ request, session: thread, done: false }, ctx);
		await chatSide(thread, (side, root) => side.joined({}, root), ctx);
		const parties = { chat, thread, project };
		const plan = async (given: readonly Given[]) => {
			await store.setAccess({ request, given: [...given], held: null }, ctx);
		};
		const missing = await inTurn(thread, async () => {
			const before = store.threads.value.find((each) => each.request === request)?.given ?? [];
			const copied = await copyRoles(reads, parties, before, plan, ctx);
			const held = copied.clean ? null : "more";
			await store.setAccess({ request, given: [...copied.given], missing: [...copied.missing], held }, ctx);
			return copied.missing;
		});
		// As this plugin's worker made it.
		const from = moved === undefined ? (begun.from as FromChat | null) : null;
		if (moved !== undefined) {
			const topic = { kind: FromChatEntry.kind, data: moved.from, parts: [...moved.parts] };
			await chatSide(thread, (side, root) => side.write({ request: `topic:${request}`, ...topic }, root), ctx);
		}
		// The bot asks from its main chat, and the thread hears it from there.
		const author: InputAuthor =
			person === null
				? { kind: "agent", session: chat, name: "Main chat" }
				: { kind: "person", person, name: row.name };
		const text = moved === undefined ? askText(begun.text, from) : begun.text;
		if (moved === undefined || moved.task !== undefined)
			await asServer(
				async (root) =>
					(await root.get(SessionControl, { session: thread })).send(
						{
							text,
							author,
							entry: { kind: ThreadAskEntry.kind, data: { text: begun.text, from } },
							requestId: request,
						},
						root,
					),
				ctx,
			);
		const card = {
			request: `card:${request}`,
			kind: ThreadCardEntry.kind,
			data: { session: thread, title },
			parts: textPart(
				`${person === null ? "You" : "The person"} started the thread “${title}”, a chat of its own. Don't do its work here, and don't answer this.`,
			),
		};
		// A topic's card is what takes it out of the main chat, which is written there.
		if (moved === undefined) await chatSide(chat, (side, root) => side.write(card, root), ctx);
		await store.change({ request, session: thread, done: true }, ctx);
		return { session: thread, title, missing: [...missing] };
	};

	const started = (row: Row): Started | undefined =>
		row.done && row.session !== null ? { session: row.session, title: row.title, missing: row.missing } : undefined;

	/** Goes on with the start `request` as it is stored now, once at a time. */
	const run = (request: string, again: boolean, ctx: Asker, moved?: Moved): Promise<Started> => {
		const now = underWay.get(request);
		if (now !== undefined) return now;
		const row = store.threads.value.find((each) => each.request === request);
		if (row === undefined) return Promise.reject(gone());
		const known = started(row);
		if (known !== undefined) return Promise.resolve(known);
		const mine = goOn(row, again, moved, ctx)
			.catch(async (error: unknown) => {
				// Refused before there was a session: nothing to go on with. Anything later, or a stop, goes on.
				const left = store.threads.value.find((each) => each.request === request);
				if (left?.session === null && ctx.abortSignal?.aborted !== true)
					await asServer((root) => store.drop({ request }, root), ctx).catch(() => undefined);
				throw error;
			})
			.finally(() => underWay.delete(request));
		underWay.set(request, mine);
		return mine;
	};
	const start = async (
		asked: Pick<Row, "bot" | "chat" | "request" | "title" | "text" | "person" | "name">,
		ctx: Asker,
		moved?: Moved,
	) => {
		const known = store.threads.value.find(({ request }) => request === asked.request);
		if (known === undefined) await store.add({ ...asked, ...NEW, moves: moved !== undefined, at: Date.now() }, ctx);
		return run(asked.request, known !== undefined, ctx, moved);
	};
	/** Puts the thread of a move that gives up away, with what it was given, or removes it where that is nothing. */
	const giveUp = async (row: Row, ctx: Asker): Promise<void> => {
		const { request, session, bot } = row;
		const rows = session === null ? [] : await things.archivedOf({ workspaces: [session] }, ctx);
		if (session === null || rows.length === 0) return undo(row, ctx);
		if (rows[0]?.archived === false) {
			if (!(await chatSide(session, (side, root) => side.used({}, root), ctx))) return undo(row, ctx);
			const project = homes.value.find((home) => home.bot === bot)?.project;
			const place = project === undefined ? undefined : await ctx.get(Workspace, { workspace: project });
			await withTicks(place, "move")?.archiveWorkspace({ workspace: session, archived: true }, ctx);
		}
		await store.change({ request, session, done: true }, ctx);
	};
	/** Ends the start `request`, which its person stopped or which gives up; one whose thread was asked already goes on. */
	const cancel = async (request: string, ctx: Asker): Promise<void> => {
		await underWay.get(request)?.catch(() => undefined);
		const row = store.threads.value.find((each) => each.request === request);
		if (row === undefined || row.done) return;
		if (row.moves) return giveUp(row, ctx);
		const { session } = row;
		if (session !== null && (await chatSide(session, (side, root) => side.used({}, root), ctx)))
			await run(request, true, ctx);
		else await undo(row, ctx);
	};
	return { store, homes, things, isLive, reads, partiesOf, chatSide, run, start, cancel };
}

/** A start nothing was done of yet. */
const NEW = { session: null, done: false, given: [], missing: [], held: null, changes: 0 };

export function serveThreadSessions(
	host: FacetHost<PiRoamPrincipal>,
	botsOf: (self: Self<PiRoamPrincipal>) => Watchable<readonly Bot[]>,
): void {
	host.serve(ThreadStore, (_params, self) => {
		const stored = self.document(Stored);
		return {
			threads: self.derive([stored], ([value]) => value.threads),
			add: async (row, ctx) => {
				let added = row;
				await stored.change((draft) => {
					const known = draft.threads.find(({ request }) => request === row.request);
					const names = new Set(draft.threads.filter(({ bot }) => bot === row.bot).map(({ title }) => title));
					let title = row.title;
					for (let n = 2; names.has(title); n++) title = `${row.title} (${n})`;
					added = known === undefined ? { ...row, title } : { ...known };
					if (known === undefined) draft.threads.push(added);
				}, ctx);
				return { ...added };
			},
			change: async ({ request, session, done }, ctx) => {
				await stored.change((draft) => {
					const row = draft.threads.find((each) => each.request === request);
					if (row === undefined) return;
					row.session = session;
					row.done = done;
					if (done) row.text = "";
				}, ctx);
				return null;
			},
			setAccess: async ({ request, given, missing, held }, ctx) => {
				await stored.change((draft) => {
					const row = draft.threads.find((each) => each.request === request);
					if (row === undefined) return;
					row.given = given;
					row.held = held;
					row.changes += 1;
					if (missing !== undefined) row.missing = missing;
				}, ctx);
				return null;
			},
			drop: async ({ request }, ctx) => {
				await stored.change((draft) => {
					draft.threads = draft.threads.filter((row) => row.request !== request);
				}, ctx);
				return null;
			},
		};
	});
	host.serve(
		BotThreads,
		(_params, principal, _admitted, self) => {
			const { store, things, isLive, reads, partiesOf, chatSide, run, start } = threads(self);
			const bots = botsOf(self);
			const threadOf = (session: SessionId) => {
				const row = store.threads.value.find((each) => each.session === session);
				const parties = row === undefined ? undefined : partiesOf(row, bots.value);
				if (row === undefined || parties === undefined) throw forbidden("bots: that is no bot's thread");
				return { row, parties };
			};
			const chatOnly = (session: SessionId) => {
				if (!bots.value.some((each) => each.session === session)) throw forbidden("bots: that is no bot's chat");
			};
			const mayNot = () => forbidden("bots: no Share there", { message: messages.message("notTaken") });
			/** A person's own starts, apart from any other's. */
			const own = principal.kind === "person" ? `${principal.person}:` : undefined;
			return {
				threads: self.derive([store.threads], ([rows]) =>
					rows.map(({ bot, title, session, at, done, request, missing, held, changes }) => ({
						bot,
						title,
						session,
						at,
						done,
						missing,
						held,
						changes,
						mine: own !== undefined && request.startsWith(own) ? request.slice(own.length) : null,
					})),
				),
				start: async ({ session, text: typed, request }, ctx) => {
					const bot = bots.value.find((each) => each.session === session);
					if (bot === undefined) throw forbidden("bots: that is no bot's chat");
					const text = typed.trim();
					if (principal.kind !== "person" || text === "")
						throw invalid("args", "bots: an empty thread", { message: messages.message("threadPlain") });
					const { person, name } = principal;
					const title = oneLine(text, 60);
					return start(
						{ bot: bot.id, chat: session, request: `${own}${request}`, title, text, person, name },
						ctx,
					);
				},
				resume: async ({ request }, ctx) => {
					const row = store.threads.value.find((each) => each.request === `${own}${request}`);
					if (own === undefined || row === undefined) throw gone();
					return run(row.request, true, ctx);
				},
				tidy: async ({ bot }, ctx) => {
					const rows = store.threads.value.filter((row) => row.bot === bot && row.session !== null);
					const sessions = rows.flatMap(({ session }) => (session === null ? [] : [session]));
					if (sessions.length === 0) return null;
					const there = await things.archivedOf({ workspaces: sessions }, ctx);
					for (const { request, session } of rows)
						if (!there.some(({ workspace }) => workspace === session)) await store.drop({ request }, ctx);
					return null;
				},
				undoMove: async ({ session, entry }, ctx) => {
					chatOnly(session);
					return chatSide(session, (side, root) => side.undoMove({ entry }, root), ctx);
				},
				moveUndone: async ({ session, entry }, ctx) => {
					chatOnly(session);
					return chatSide(session, (side, root) => side.moveUndone({ entry }, root), ctx);
				},
				access: async ({ session }, ctx) => {
					const { parties } = threadOf(session);
					const rows = await ownRows(reads, session, parties.project, ctx);
					return rows.map(({ place: { workspace, name }, role }) => ({ workspace, name, role }));
				},
				takeBack: ({ session, workspace }, ctx) =>
					inTurn(session, async () => {
						const { row, parties } = threadOf(session);
						const left = await takeBack(reads, parties, workspace, ctx);
						const given = row.given.filter(
							(each) => left.includes(each.workspace) || (workspace !== null && each.workspace !== workspace),
						);
						// What it still waits for, if anything, its next check finds.
						await store.setAccess({ request: row.request, given, held: left.length > 0 ? row.held : null }, ctx);
						if (left.length > 0) throw mayNot();
						return null;
					}),
				lower: ({ session }, ctx) =>
					inTurn(session, async () => {
						const { row, parties } = threadOf(session);
						if (!(await isLive(parties.chat, ctx))) throw mayNot();
						const { given, clean } = await lower(reads, parties, row.given, ctx);
						await store.setAccess({ request: row.request, given: [...given], held: clean ? null : "more" }, ctx);
						if (!clean) throw mayNot();
						return null;
					}),
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		BotWork,
		({ session }, _principal, _admitted, self) => {
			const { store, homes, isLive, reads, partiesOf, chatSide, run, start, cancel } = threads(self);
			const bots = botsOf(self);
			const isChat = (now: readonly Bot[], homed: readonly { readonly bot: string }[]) => {
				const bot = now.find((each) => each.session === session)?.id;
				return bot !== undefined && homed.some((home) => home.bot === bot) ? bot : undefined;
			};
			const thisBot = () => {
				const bot = isChat(bots.value, homes.value);
				if (bot === undefined) throw forbidden("bots: only a bot's main chat starts threads");
				return bot;
			};
			return {
				is: self.derive([bots, homes, store.threads], ([now, homed, rows]) =>
					isChat(now, homed) !== undefined
						? "chat"
						: rows.some((row) => row.session === session)
							? "thread"
							: "none",
				),
				start: ({ title, text, request }, ctx) =>
					start(
						{
							bot: thisBot(),
							chat: session,
							request: `${session}:${request}`,
							title,
							text,
							person: null,
							name: "",
						},
						ctx,
					),
				startMoved: ({ title, request, parts, from, task }, ctx) =>
					start(
						{
							bot: thisBot(),
							chat: session,
							request: `${session}:${request}`,
							title,
							text: "",
							person: null,
							name: "",
						},
						ctx,
						{ parts, from, task },
					),
				resume: async (_args, ctx) => {
					for (const row of store.threads.value)
						if (row.chat === session && row.person === null && !row.done && !row.moves)
							// One that can't go on now holds up no other: it is tried again when this chat's worker next starts.
							await run(row.request, true, ctx).catch((error: unknown) => {
								if (ctx.abortSignal?.aborted) throw error;
							});
					return null;
				},
				cancel: async ({ request }, ctx) => {
					await cancel(`${session}:${request}`, ctx);
					return null;
				},
				check: (_args, ctx) =>
					inTurn(session, async () => {
						const row = store.threads.value.find((each) => each.session === session);
						const wait = async (held: Held): Promise<boolean> => {
							if (row !== undefined && row.held !== held)
								await store.setAccess({ request: row.request, given: row.given, held }, ctx);
							return held === null;
						};
						try {
							const places = await reads.placesOf(session, ctx);
							const outside = places.some((each) => ![each.workspace, ...each.above].includes(session));
							// Most have no role anywhere: there is nothing to compare. One that was Admin may have more than places show.
							if (!outside && row?.given.some(({ role }) => role === "admin") !== true) return await wait(null);
							const parties = row === undefined ? undefined : partiesOf(row, bots.value);
							if (row === undefined || parties === undefined || !(await isLive(parties.chat, ctx)))
								return await wait("chat");
							const { given, clean } = await lower(reads, parties, row.given, ctx);
							const held = clean ? null : "more";
							if (held !== row.held || given !== row.given)
								await store.setAccess({ request: row.request, given: [...given], held }, ctx);
							return clean;
						} catch (error) {
							if (ctx.abortSignal?.aborted) throw error;
							return await wait("unread");
						}
					}),
				tell: async ({ line, request }, ctx) => {
					const thread = store.threads.value.find((row) => row.session === session);
					// The bot's chat now: it may have been made again since.
					const chat = bots.value.find(({ id }) => id === thread?.bot)?.session;
					if (thread === undefined || chat === undefined)
						throw forbidden("bots: only a bot's thread tells its main chat");
					const { title } = thread;
					const said = oneLine(line, LINE_MAX);
					const entry = {
						request: `tell:${session}:${request}`,
						kind: ThreadLineEntry.kind,
						data: { session, title, line: said },
						parts: textPart(`Thread “${title}”: ${said} (For your information; don't answer this.)`),
					};
					await chatSide(chat, (side, root) => side.write(entry, root), ctx);
					return null;
				},
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session ? allow({}) : deny("bots: its worker only"),
				),
		},
	);
}
