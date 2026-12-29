// What access a bot's thread has outside the bot's project: a copy of the bot's own roles there, never more.
//
// Every role is given and taken as the caller: a person, or a session's agents, where they are Admin. The server is no
// party and can do neither. A role that the caller may not give is left out and named.
//
// "Own" leaves an elevation out: Admin that the bot was given for a while. A row below a copied one can hold the bot back
// (None, or a lower role), so after copying, what the thread reaches is compared with what the bot reaches, and lowered.
import {
	arr,
	type Ctx,
	NO_THING,
	obj,
	oneOf,
	type PiRoamPrincipal,
	type SessionId,
	ShareList,
	type ShareRow,
	type Static,
	str,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";

type Asker = Ctx<PiRoamPrincipal>;

const RANKS = ["none", "viewer", "participant", "editor", "admin"] as const;
export const ThreadRole = oneOf(...RANKS);
export type ThreadRole = Static<typeof ThreadRole>;
const rank = (role: ThreadRole): number => RANKS.indexOf(role);

/** A role of a thread at a place; `none` holds it back from what it has above. */
export const Given = obj({ workspace: WorkspaceId, role: ThreadRole });
export type Given = Static<typeof Given>;
/** A role of the bot that its thread did not get. */
export const Missing = obj({ workspace: WorkspaceId, name: str(), role: ThreadRole });
export type Missing = Static<typeof Missing>;

/** A place a session's agents reach, as its worker lists them; `above`: the places it is in, the highest first. */
export const Reached = obj({ workspace: WorkspaceId, name: str(), role: ThreadRole, above: arr(WorkspaceId) });
export type Reached = Static<typeof Reached>;

type Reads = { readonly placesOf: (session: SessionId, ctx: Asker) => Promise<readonly Reached[]> };

/** The row of `session`'s agents in Share's list of `workspace`; none also where the caller may not read that. */
async function rowAt(workspace: WorkspaceId, session: SessionId, ctx: Asker): Promise<ShareRow | undefined> {
	try {
		const { list } = await ctx.get(ShareList, { workspace, thing: NO_THING });
		const { rows } = (await until(list, () => true, ctx))!;
		return rows.find(({ party }) => party.kind === "agent" && party.session === session);
	} catch (error) {
		if (ctx.abortSignal?.aborted) throw error;
		return undefined;
	}
}

/** The role a row gives without an elevation. */
const ownRole = (row: ShareRow | undefined): ThreadRole =>
	row === undefined ? "none" : row.elevation?.decides === true ? row.elevation.under : row.role;

/** The places outside `project` and the session itself, the highest first. */
const outside = (places: readonly Reached[], session: SessionId, project: WorkspaceId): readonly Reached[] =>
	places
		.filter(({ workspace, above }) => ![workspace, ...above].some((each) => each === session || each === project))
		.sort((a, b) => a.above.length - b.above.length);

export type Parties = { readonly chat: SessionId; readonly thread: SessionId; readonly project: WorkspaceId };

/** The rows `session` has of its own outside `project`, an elevation left out. */
export async function ownRows(
	{ placesOf }: Reads,
	session: SessionId,
	project: WorkspaceId,
	ctx: Asker,
): Promise<{ readonly place: Reached; readonly role: ThreadRole; readonly extras: readonly string[] }[]> {
	const places = outside(await placesOf(session, ctx), session, project);
	const listed = new Map(places.map(({ workspace, role }) => [workspace, role]));
	const elevated = new Set<WorkspaceId>();
	const found = [];
	for (const place of places) {
		const { workspace, role, above } = place;
		const over = above.findLast((each) => listed.has(each));
		// The role from above needs no row; under an elevation a row of its own doesn't show in the list.
		if (over !== undefined && listed.get(over) === role && !above.some((each) => elevated.has(each))) continue;
		const row = await rowAt(workspace, session, ctx);
		if (row?.elevation?.from === null) elevated.add(workspace);
		if (row?.rowHere === true && ownRole(row) !== "none")
			found.push({ place, role: ownRole(row), extras: row.extrasHere });
	}
	return found;
}

/** Sets the role of `session`'s agents at a place as the caller; whether they may. `none` with `unset` removes the row. */
async function setRole(session: SessionId, { workspace, role }: Given, unset: boolean, ctx: Asker): Promise<boolean> {
	try {
		const share = withTicks(await ctx.get(Workspace, { workspace }), "share");
		if (share === undefined) return false;
		const party = { kind: "agent", session } as const;
		if (role === "none" && unset) await share.unsetRole({ party }, ctx);
		else await share.setRole({ party, role }, ctx);
		return true;
	} catch (error) {
		if (ctx.abortSignal?.aborted) throw error;
		return false;
	}
}

/**
 * Where the thread has more than the bot by a role in `given`, and what the bot has there. A role that someone gave the
 * thread by hand is theirs to decide: it is left alone.
 */
export async function excess(
	{ placesOf }: Reads,
	{ chat, thread, project }: Parties,
	given: readonly Given[],
	ctx: Asker,
): Promise<Given[]> {
	if (given.length === 0) return [];
	const bot = new Map((await placesOf(chat, ctx)).map(({ workspace, role }) => [workspace, role]));
	/** Where the bot is Admin of its own: that passes to all below. */
	const admin = new Set<WorkspaceId>();
	const over: Given[] = [];
	for (const { workspace, role, above } of outside(await placesOf(thread, ctx), thread, project)) {
		if (above.some((each) => admin.has(each))) continue;
		let has = bot.get(workspace) ?? "none";
		// Admin may be an elevation, there or above.
		if (has === "admin") {
			has = ownRole(await rowAt(workspace, chat, ctx));
			if (has === "admin") admin.add(workspace);
		}
		if (rank(role) <= rank(has)) continue;
		const row = await rowAt(workspace, thread, ctx);
		const from = row?.from ?? workspace;
		if (given.some((each) => each.workspace === from && each.role === row?.set)) over.push({ workspace, role: has });
	}
	return over;
}

/** Whether the thread has more than the bot at a place in `given`: one read each, of neither's worker. */
export async function exceeds({ chat, thread }: Parties, given: readonly Given[], ctx: Asker): Promise<boolean> {
	for (const { workspace, role } of given) {
		const row = await rowAt(workspace, thread, ctx);
		if (row?.rowHere !== true || row.set !== role) continue;
		if (rank(role) > rank(ownRole(await rowAt(workspace, chat, ctx)))) return true;
	}
	return false;
}

/** Lowers the thread to what the bot has, as the caller; answers what the caller may not lower. */
export async function lower(
	reads: Reads,
	parties: Parties,
	given: readonly Given[],
	ctx: Asker,
): Promise<{ readonly given: readonly Given[]; readonly left: readonly Given[] }> {
	let now = given;
	for (;;) {
		const over = await excess(reads, parties, now, ctx);
		const [first] = over;
		if (first === undefined) return { given: now, left: [] };
		const rowIsHere = now.some(({ workspace }) => workspace === first.workspace);
		// Its own row where the bot has nothing goes; below a row, None holds it back.
		if (!(await setRole(parties.thread, first, rowIsHere, ctx))) return { given: now, left: over };
		now = now.filter(({ workspace }) => workspace !== first.workspace);
		if (first.role !== "none" || !rowIsHere) now = [...now, first];
	}
}

/**
 * Gives a new thread the bot's roles as the caller. `plan` hears what is about to be given, so that a stop in between
 * leaves no role that nobody knows of.
 */
export async function copyRoles(
	reads: Reads,
	parties: Parties,
	plan: (given: readonly Given[]) => Promise<void>,
	ctx: Asker,
): Promise<{ readonly given: readonly Given[]; readonly missing: readonly Missing[] }> {
	const { chat, thread, project } = parties;
	const rows = await ownRows(reads, chat, project, ctx);
	await plan(rows.map(({ place, role }) => ({ workspace: place.workspace, role })));
	let given: readonly Given[] = [];
	const missing: Missing[] = [];
	for (const { place, role, extras } of rows) {
		const { workspace, name } = place;
		if (!(await setRole(thread, { workspace, role }, false, ctx))) {
			missing.push({ workspace, name, role });
			continue;
		}
		given = [...given, { workspace, role }];
		for (const extra of extras) {
			const share = withTicks(await ctx.get(Workspace, { workspace }), "share");
			const party = { kind: "agent", session: thread } as const;
			await share?.setRoleExtra({ party, extra, on: true }, ctx).catch(() => {
				missing.push({ workspace, name: `${name} (${extra})`, role });
			});
		}
	}
	let lowered = await lower(reads, parties, given, ctx);
	while (lowered.left.length > 0) {
		// It can't be held back there: then not the role above it either.
		const over = lowered.left[0]!;
		const path = (await reads.placesOf(thread, ctx)).find(({ workspace }) => workspace === over.workspace);
		const from = [over.workspace, ...(path?.above ?? []).toReversed()];
		const at = from.find((each) => lowered.given.some(({ workspace }) => workspace === each));
		const back = rows.find(({ place }) => place.workspace === at);
		if (back === undefined || !(await setRole(thread, { workspace: back.place.workspace, role: "none" }, true, ctx)))
			throw new Error("bots: a role could be given to a thread and not be taken back");
		missing.push({ workspace: back.place.workspace, name: back.place.name, role: back.role });
		const rest = lowered.given.filter(({ workspace }) => workspace !== back.place.workspace);
		lowered = await lower(reads, parties, rest, ctx);
	}
	return { given: lowered.given, missing };
}

/** Takes back the thread's roles outside the project, all or that at `only`, as the caller; answers those left. */
export async function takeBack(
	reads: Reads,
	{ thread, project }: Parties,
	only: WorkspaceId | null,
	ctx: Asker,
): Promise<readonly WorkspaceId[]> {
	const left: WorkspaceId[] = [];
	// The lowest first: a None below would else be left with nothing above it to hold back.
	for (const { place } of (await ownRows(reads, thread, project, ctx)).reverse()) {
		const { workspace } = place;
		if (only !== null && only !== workspace) continue;
		if (!(await setRole(thread, { workspace, role: "none" }, true, ctx))) left.push(workspace);
	}
	return left;
}
