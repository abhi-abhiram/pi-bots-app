// What access a bot's thread has outside the bot's project: a copy of the bot's own roles there, never more.
//
// Every role is given and taken as the caller: a person, or a session's agents, where they are Admin. The server is no
// party and can do neither, but it reads the roles anywhere, so nothing depends on what the caller may see. What can't be
// read throws: whoever asks must then let the thread do nothing, and never take it for "no role". What was written is read
// again, since an answer can be lost after the role was set, and a role from above can stand in its way.
//
// "Own" leaves an elevation out: Admin that the bot was given for a while.
//
// A thread never has more for a moment either. Giving starts with the lowest places, those the bot is kept out of first.
// Taking a role never removes its row while another above it would reach there in its stead: None takes its place.
import {
	arr,
	type Ctx,
	obj,
	oneOf,
	type PiRoamPrincipal,
	type SessionId,
	type ShareRow,
	type Static,
	str,
	type ThingId,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";

type Asker = Ctx<PiRoamPrincipal>;

const RANKS = ["none", "viewer", "participant", "editor", "admin"] as const;
export const ThreadRole = oneOf(...RANKS);
export type ThreadRole = Static<typeof ThreadRole>;
const rank = (role: ThreadRole): number => RANKS.indexOf(role);

/** A role this plugin gave a thread at a place. */
export const Given = obj({ workspace: WorkspaceId, role: ThreadRole });
export type Given = Static<typeof Given>;
/** A role of the bot that its thread did not get. */
export const Missing = obj({ workspace: WorkspaceId, name: str(), role: ThreadRole });
export type Missing = Static<typeof Missing>;

/** A place a session's agents reach, as its worker lists them; `above`: the places it is in, the highest first. */
export const Reached = obj({ workspace: WorkspaceId, name: str(), role: ThreadRole, above: arr(WorkspaceId) });
export type Reached = Static<typeof Reached>;
type Place = Omit<Reached, "role">;

type Below = {
	readonly workspace: WorkspaceId;
	readonly name: string;
	readonly private: boolean;
	readonly leaf: boolean;
};

/** What is read, by the server; each throws where it can't. */
export type Reads = {
	readonly placesOf: (session: SessionId, ctx: Asker) => Promise<readonly Reached[]>;
	/** Who has a role at a place, or on a thing there. */
	readonly rolesAt: (workspace: WorkspaceId, thing: ThingId | null, ctx: Asker) => Promise<readonly ShareRow[]>;
	/** The places right below one; a `leaf` holds none. */
	readonly below: (workspace: WorkspaceId, ctx: Asker) => Promise<readonly Below[]>;
	readonly thingsIn: (workspace: WorkspaceId, ctx: Asker) => Promise<readonly ThingId[]>;
	/** Whether it is there and not archived. */
	readonly isLive: (workspace: WorkspaceId, ctx: Asker) => Promise<boolean>;
};
export type Parties = { readonly chat: SessionId; readonly thread: SessionId; readonly project: WorkspaceId };

/** The role a row gives without an elevation. */
const ownRole = (row: ShareRow | undefined): ThreadRole =>
	row === undefined ? "none" : row.elevation?.decides === true ? row.elevation.under : row.role;

const rowOf = async (reads: Reads, session: SessionId, at: WorkspaceId, thing: ThingId | null, ctx: Asker) =>
	(await reads.rolesAt(at, thing, ctx)).find(({ party }) => party.kind === "agent" && party.session === session);

const isIn = ({ workspace, above }: Place, place: WorkspaceId): boolean => workspace === place || above.includes(place);

/** The places a session reaches but for itself, the highest first. */
async function reached(reads: Reads, session: SessionId, ctx: Asker): Promise<readonly Reached[]> {
	const places = (await reads.placesOf(session, ctx)).filter((place) => !isIn(place, session));
	return places.sort((a, b) => a.above.length - b.above.length);
}

/** The own role of `session` at each of its `places`. */
async function ownRoles(reads: Reads, session: SessionId, places: readonly Reached[], ctx: Asker) {
	const own = new Map<WorkspaceId, ThreadRole>();
	/** Where Admin is its own: that passes to all below. */
	const admin = new Set<WorkspaceId>();
	for (const { workspace, role, above } of places) {
		// Only Admin may be an elevation, there or above.
		const has =
			role !== "admin" || above.some((each) => admin.has(each))
				? role
				: ownRole(await rowOf(reads, session, workspace, null, ctx));
		if (has === "admin") admin.add(workspace);
		own.set(workspace, has);
	}
	return own;
}

/** The rows that decide what `session` has outside `project`, an elevation left out, the highest first. */
export async function ownRows(
	reads: Reads,
	session: SessionId,
	project: WorkspaceId,
	ctx: Asker,
): Promise<{ readonly place: Reached; readonly role: ThreadRole }[]> {
	const found = [];
	const roles = new Map<WorkspaceId, ThreadRole>();
	/** Where Admin is for a while: below it a row of its own doesn't show in the role. */
	const elevated = new Set<WorkspaceId>();
	for (const place of await reached(reads, session, ctx)) {
		const { workspace, role, above } = place;
		roles.set(workspace, role);
		if (isIn(place, project)) continue;
		// One with the same role as the place above shows once that one is gone.
		if (roles.get(above.at(-1)!) === role && !above.some((each) => elevated.has(each))) continue;
		const row = await rowOf(reads, session, workspace, null, ctx);
		if (row?.elevation?.decides === true) elevated.add(workspace);
		if (row?.rowHere === true && ownRole(row) !== "none") found.push({ place, role: ownRole(row) });
	}
	return found;
}

/**
 * Asks for a change of a role as the caller; whether `holds` of the row there afterwards. The answer counts for less: it
 * can be lost after the write (`answered` is false then).
 */
async function change(
	reads: Reads,
	session: SessionId,
	workspace: WorkspaceId,
	act: (share: Share, party: { readonly kind: "agent"; readonly session: SessionId }) => Promise<unknown>,
	holds: (row: ShareRow | undefined, answered: boolean) => boolean,
	ctx: Asker,
): Promise<boolean> {
	let answered = false;
	try {
		const share = await shareAt(workspace, ctx);
		if (share !== undefined) {
			await act(share, { kind: "agent", session });
			answered = true;
		}
	} catch (error) {
		if (ctx.abortSignal?.aborted) throw error;
	}
	return holds(await rowOf(reads, session, workspace, null, ctx), answered);
}
const shareAt = async (workspace: WorkspaceId, ctx: Asker) =>
	withTicks(await ctx.get(Workspace, { workspace }), "share");
type Share = NonNullable<Awaited<ReturnType<typeof shareAt>>>;

/**
 * Sets the own role of `session` at a place, None too; whether it has that, and no more, there now. No list shows a None
 * that nothing above has to be stopped by yet, so there only the answer tells.
 */
const setRole = (reads: Reads, session: SessionId, { workspace, role }: Given, ctx: Asker): Promise<boolean> =>
	change(
		reads,
		session,
		workspace,
		(share, party) => share.setRole({ party, role }, ctx),
		(row, answered) => ownRole(row) === role && (role === "none" ? answered : row?.rowHere === true),
		ctx,
	);

/** Leaves `session` no role at a place; whether it has none there now. */
async function clear(reads: Reads, session: SessionId, { workspace, above }: Place, ctx: Asker): Promise<boolean> {
	// Without its row a role from above would take its place: then None stands there.
	const reaches = (await reads.placesOf(session, ctx)).some((place) => above.includes(place.workspace));
	if (!reaches) {
		const act = (share: Share, party: Parameters<Share["unsetRole"]>[0]["party"]) => share.unsetRole({ party }, ctx);
		if (await change(reads, session, workspace, act, (row) => ownRole(row) === "none", ctx)) return true;
	}
	const none = (share: Share, party: Parameters<Share["setRole"]>[0]["party"]) =>
		share.setRole({ party, role: "none" }, ctx);
	return change(reads, session, workspace, none, (row) => ownRole(row) === "none", ctx);
}

/**
 * Takes the roles on single things at `workspace` and below that no person gave `session`: a thread that is Admin there
 * can give itself some, and keeps them when its role there goes. Whether none is left.
 */
async function clearThings(reads: Reads, session: SessionId, workspace: WorkspaceId, ctx: Asker): Promise<boolean> {
	let clean = true;
	const places = [{ workspace, leaf: false }];
	for (let at = places.pop(); at !== undefined; at = places.pop()) {
		const { workspace: place, leaf } = at;
		if (place === session) continue;
		for (const thing of await reads.thingsIn(place, ctx)) {
			const theirs = async () => {
				const row = await rowOf(reads, session, place, thing, ctx);
				return row?.rowHere === true && row.by.kind !== "person";
			};
			if (!(await theirs())) continue;
			const party = { kind: "agent", session } as const;
			await (await shareAt(place, ctx).catch(() => undefined))
				?.unsetRole({ party, thing }, ctx)
				.catch(() => undefined);
			if (await theirs()) clean = false;
		}
		if (!leaf) places.push(...(await reads.below(place, ctx)));
	}
	return clean;
}

type Excess = {
	readonly place: Place;
	/** What the bot has there. */
	readonly role: ThreadRole;
	/** Whether the thread's role comes from a row at that place. */
	readonly here: boolean;
};

/**
 * Where the thread has more than the bot, the highest first; not where lowering the places above does it. A role that a
 * person gave the thread by hand is theirs to decide: it is left alone. Any other counts, whoever set it: as Admin, the
 * thread can set its own.
 */
async function excess(
	reads: Reads,
	{ chat, thread }: Parties,
	given: readonly Given[],
	ctx: Asker,
): Promise<readonly Excess[]> {
	const places = await reached(reads, thread, ctx);
	if (places.length === 0) return [];
	const bot = await ownRoles(reads, chat, await reached(reads, chat, ctx), ctx);
	/** What the thread will have once what is found is lowered. */
	const then = new Map<WorkspaceId, ThreadRole>();
	const over: Excess[] = [];
	for (const place of places) {
		const { workspace, role, above } = place;
		const has = bot.get(workspace) ?? "none";
		then.set(workspace, role);
		if (rank(role) <= rank(has)) continue;
		const row = await rowOf(reads, thread, workspace, null, ctx);
		const mine = ownRole(row);
		then.set(workspace, mine);
		if (row === undefined || rank(mine) <= rank(has)) continue;
		const from = row.from ?? workspace;
		// Under an elevation the row doesn't say where the role below it comes from.
		const byPlugin =
			row.elevation?.decides === true
				? given.some((each) => isIn(place, each.workspace))
				: row.by.kind !== "person" || given.some((each) => each.workspace === from && each.role === row.set);
		if (!byPlugin) continue;
		const here = row.rowHere && from === workspace;
		const left = then.get(above.at(-1)!) ?? "none";
		if (!row.rowHere && rank(left) <= rank(has)) {
			then.set(workspace, left);
			continue;
		}
		then.set(workspace, has);
		over.push({ place, role: has, here });
	}
	return over;
}

/**
 * Those of `given` that still stand, so that a role a person gives there later is not taken for this plugin's. Admin stays
 * known also without its row: the thread may have more by it, which `lower` takes.
 */
async function standing(reads: Reads, thread: SessionId, given: readonly Given[], ctx: Asker) {
	const stand: Given[] = [];
	for (const each of given) {
		const known = stand.some(({ workspace, role }) => workspace === each.workspace && role === each.role);
		if (known) continue;
		const row =
			each.role !== "admin" && (await reads.isLive(each.workspace, ctx))
				? await rowOf(reads, thread, each.workspace, null, ctx)
				: null;
		// One that Admin above hides can't be told: it stands.
		if (row === null || (row?.rowHere === true && (row.from !== null || row.set === each.role))) stand.push(each);
	}
	return stand.length === given.length ? given : stand;
}

/** How often the thread is lowered and looked at again: once is enough unless roles change meanwhile. */
const ROUNDS = 5;

/**
 * Lowers the thread to what the bot has, as the caller; `clean` where it has no more now. `given` in the answer is what
 * this plugin gave it that stands.
 */
export async function lower(
	reads: Reads,
	parties: Parties,
	given: readonly Given[],
	ctx: Asker,
): Promise<{ readonly given: readonly Given[]; readonly clean: boolean }> {
	const { chat, thread } = parties;
	let now = given;
	// First what it may have as Admin on single things, while it is Admin there and can give that up itself.
	if (now.some(({ role }) => role === "admin")) {
		const bot = await ownRoles(reads, chat, await reached(reads, chat, ctx), ctx);
		for (const { workspace, role } of given) {
			if (role !== "admin" || bot.get(workspace) === "admin" || !(await reads.isLive(workspace, ctx))) continue;
			if (!(await clearThings(reads, thread, workspace, ctx))) return { given: now, clean: false };
			// Without a role there that was all.
			if (ownRole(await rowOf(reads, thread, workspace, null, ctx)) === "none")
				now = now.filter((each) => each.workspace !== workspace);
		}
	}
	for (let round = 0; round < ROUNDS; round++) {
		const over = await excess(reads, parties, now, ctx);
		if (over.length === 0) return { given: await standing(reads, thread, now, ctx), clean: true };
		let lowered = false;
		// What comes from above is stopped first, the lowest place first: a thread that lowers itself needs that role for it.
		for (const { place, role } of [
			...over.filter(({ here }) => !here).reverse(),
			...over.filter(({ here }) => here),
		]) {
			const { workspace } = place;
			// Known before it is seen: under an Admin above that goes next, a role does not show yet.
			if (role !== "none") now = [...now, { workspace, role }];
			const done =
				role === "none"
					? await clear(reads, thread, place, ctx)
					: await setRole(reads, thread, { workspace, role }, ctx);
			if (!done) continue;
			lowered = true;
			now = now.filter((each) => each.workspace !== workspace || each.role === role);
		}
		if (!lowered) break;
	}
	return { given: now, clean: false };
}

/** The roles a thread needs to have what its bot has outside the project, the highest first; None where a role from above has to stop. */
async function rolesOf(reads: Reads, { chat, thread, project }: Parties, ctx: Asker) {
	const places = await reached(reads, chat, ctx);
	const own = await ownRoles(reads, chat, places, ctx);
	/** Those that no role from above reaches, but Admin. */
	const closed = new Set<WorkspaceId>();
	const leaves = new Set<WorkspaceId>();
	const rows: { readonly place: Place; readonly role: ThreadRole }[] = [];
	for (const place of places) {
		if (isIn(place, project)) continue;
		const { workspace, above } = place;
		const role = own.get(workspace)!;
		const over = own.get(above.at(-1)!) ?? "none";
		if (role !== (over === "admin" || !closed.has(workspace) ? over : "none")) rows.push({ place, role });
		if (role === "none" || role === "admin" || leaves.has(workspace)) continue;
		for (const child of await reads.below(workspace, ctx)) {
			if (child.leaf) leaves.add(child.workspace);
			if (child.private) closed.add(child.workspace);
			else if (!own.has(child.workspace) && ![project, chat, thread].includes(child.workspace)) {
				// Made since the bot's places were read, it is no place the bot is kept out of.
				if ((await rowOf(reads, chat, child.workspace, null, ctx)) !== undefined) continue;
				rows.push({ place: { ...child, above: [...above, workspace] }, role: "none" });
			}
		}
	}
	return rows.sort((a, b) => a.place.above.length - b.place.above.length);
}

/**
 * Gives a new thread the bot's roles as the caller. `before` is what an earlier try of the same start may have given it.
 * `plan` hears all it may have before any is given, so that a stop in between leaves no role that nobody knows of.
 */
export async function copyRoles(
	reads: Reads,
	parties: Parties,
	before: readonly Given[],
	plan: (given: readonly Given[]) => Promise<void>,
	ctx: Asker,
): Promise<{ readonly given: readonly Given[]; readonly missing: readonly Missing[]; readonly clean: boolean }> {
	const { chat, thread } = parties;
	const rows = await rolesOf(reads, parties, ctx);
	const planned = rows.flatMap(({ place: { workspace }, role }) => (role === "none" ? [] : [{ workspace, role }]));
	await plan([...before, ...planned]);
	const missing: Missing[] = [];
	const set: { readonly place: Place; readonly role: ThreadRole }[] = [];
	const failed: typeof rows = [];
	for (const row of rows.toReversed()) {
		const { workspace, name } = row.place;
		// A place below that could not be held back would get this role, unless one in between decides there.
		const spills = failed.some(
			({ place, role }) =>
				rank(role) < rank(row.role) &&
				place.above.includes(workspace) &&
				!set.some((each) => place.above.includes(each.place.workspace) && each.place.above.includes(workspace)),
		);
		if (spills || !(await setRole(reads, thread, { workspace, role: row.role }, ctx))) {
			failed.push(row);
			if (row.role !== "none") missing.push({ workspace, name, role: row.role });
			continue;
		}
		set.push(row);
	}
	// Roles of other plugins can't be compared by rank: they are never given, only named.
	for (const { place, role } of rows) {
		const { workspace, name } = place;
		for (const extra of (await rowOf(reads, chat, workspace, null, ctx))?.extras ?? [])
			missing.push({ workspace, name: `${name} (${extra})`, role });
	}
	const given = set.flatMap(({ place: { workspace }, role }) => (role === "none" ? [] : [{ workspace, role }]));
	return { ...(await lower(reads, parties, [...before, ...given], ctx)), missing: missing.reverse() };
}

/** Takes back the thread's roles outside the project, all or that at `only`, as the caller; answers those left. */
export async function takeBack(
	reads: Reads,
	{ thread, project }: Parties,
	only: WorkspaceId | null,
	ctx: Asker,
): Promise<readonly WorkspaceId[]> {
	const take = async (place: Reached): Promise<boolean> => {
		const things = place.role !== "admin" || (await clearThings(reads, thread, place.workspace, ctx));
		return (await clear(reads, thread, place, ctx)) && things;
	};
	if (only !== null) {
		const place = (await reached(reads, thread, ctx)).find(({ workspace }) => workspace === only);
		return place === undefined || (await take(place)) ? [] : [only];
	}
	const asked = new Set<WorkspaceId>();
	const left: WorkspaceId[] = [];
	for (;;) {
		// The highest first, so that None has to stand in fewer places; one that it had hidden shows up after it.
		const rows = await ownRows(reads, thread, project, ctx);
		const place = rows.find(({ place: { workspace } }) => !asked.has(workspace))?.place;
		if (place === undefined) return left;
		asked.add(place.workspace);
		if (!(await take(place))) left.push(place.workspace);
	}
}
