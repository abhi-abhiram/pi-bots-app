// The rules of a thread's access over many small Pis made up at random: places in places, some Private, roles anywhere,
// a caller who may not write everywhere, and answers that are lost after the write. After every single write the thread has
// no more than its bot, or, where it is lowered or roles are taken back, no more than before that write.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId, ShareRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { copyRoles, type Given, lower, type Reads, type ThreadRole, takeBack } from "../access.ts";

const RANKS: readonly ThreadRole[] = ["none", "viewer", "participant", "editor", "admin"];
const rank = (role: ThreadRole): number => RANKS.indexOf(role);
const chat = "chat" as SessionId;
const thread = "thread" as SessionId;
const project = "project" as WorkspaceId;
type By = "person" | "chat" | "thread";
type Row = { readonly role: ThreadRole; readonly by: By };

/** Numbers that look random and are the same at every run. */
const numbers = (seed: number) => {
	let state = seed * 7919 + 1;
	return (below: number): number => {
		state = (state * 1103515245 + 12345) & 0x7fffffff;
		return (state >> 8) % below;
	};
};

function pi(seed: number) {
	const pick = numbers(seed);
	const places = [{ id: "pi", parent: "", private: false }];
	for (let n = 1; n <= 7; n++)
		places.push({ id: `p${n}`, parent: places[pick(places.length)]!.id, private: pick(5) === 0 });
	places.push({ id: project, parent: "pi", private: true });
	const placeOf = (id: string) => places.find((place) => place.id === id)!;
	const above = (id: string): string[] => {
		const { parent } = placeOf(id);
		return parent === "" ? [] : [...above(parent), parent];
	};
	const rows = {
		chat: new Map<string, Row>([[project, { role: "admin", by: "person" }]]),
		thread: new Map<string, Row>(),
	};
	/** As Pi Roam has it: Admin above passes everything, else the nearest row decides, up to a Private place. */
	const decides = (who: "chat" | "thread", at: string): { readonly from: string; readonly row: Row } | undefined => {
		const path = [at, ...above(at).reverse()];
		const admin = path.find((each) => rows[who].get(each)?.role === "admin");
		if (admin !== undefined) return { from: admin, row: rows[who].get(admin)! };
		for (const each of path) {
			const row = rows[who].get(each);
			if (row !== undefined) return row.role === "none" ? undefined : { from: each, row };
			if (placeOf(each).private) return undefined;
		}
		return undefined;
	};
	const roleOf = (who: "chat" | "thread", at: string): ThreadRole => decides(who, at)?.row.role ?? "none";
	const roles = (who: "chat" | "thread") => places.map(({ id }) => rank(roleOf(who, id)));
	/** Places where the caller may write no role; and whether an answer is lost now and then. */
	const closed = new Set(places.filter(() => pick(6) === 0).map(({ id }) => id));
	const flaky = pick(3) === 0;
	let onWrite = () => {};
	let caller: By = "person";
	const write = (at: string, row: Row | undefined) => {
		if (caller === "person" ? closed.has(at) : roleOf(caller, at) !== "admin") throw new Error("refused");
		if (row === undefined) rows.thread.delete(at);
		else rows.thread.set(at, row);
		onWrite();
		if (flaky && pick(3) === 0) throw new Error("the answer was lost");
	};
	const reads: Reads = {
		placesOf: async (session) =>
			places.flatMap(({ id }) => {
				const role = roleOf(session as "chat", id);
				return role === "none"
					? []
					: [{ workspace: id as WorkspaceId, name: id, role, above: above(id) as WorkspaceId[] }];
			}),
		rolesAt: async (workspace, thing) =>
			(["chat", "thread"] as const).flatMap((who) => {
				const found = thing === null ? decides(who, workspace) : undefined;
				if (found === undefined) return [];
				const row = {
					party: { kind: "agent", session: who },
					role: found.row.role,
					set: found.row.role,
					from: found.from === workspace ? null : found.from,
					by: { kind: found.row.by === "person" ? "person" : "agent" },
					rowHere: rows[who].has(workspace),
					extras: [],
					elevation: null,
				};
				return [row as unknown as ShareRow];
			}),
		below: async (workspace) =>
			places.flatMap((place) =>
				place.parent === workspace
					? [{ workspace: place.id as WorkspaceId, name: place.id, private: place.private, leaf: false }]
					: [],
			),
		thingsIn: async () => [],
		isLive: async () => true,
	};
	const ctx = {
		get: async (_contract: unknown, { workspace }: { workspace: string }) => ({
			granted: new Set(["share"]),
			setRole: async ({ role }: { role: ThreadRole }) => write(workspace, { role, by: caller }),
			unsetRole: async () => write(workspace, undefined),
		}),
	} as never;
	return {
		pick,
		places,
		rows,
		roles,
		closed,
		reads,
		ctx,
		watch: (act: () => void) => {
			onWrite = act;
		},
		/** Who writes from now on: a person, or the agents of a session, where they are Admin. */
		as: (who: By) => {
			caller = who;
		},
		/** Sets some of the bot's roles anew. */
		shuffle: () => {
			for (const { id } of places)
				if (id !== project && pick(3) === 0) {
					if (pick(3) === 0) rows.chat.delete(id);
					else rows.chat.set(id, { role: RANKS[pick(RANKS.length)]!, by: "person" });
				}
		},
		show: () => JSON.stringify({ places, chat: [...rows.chat], thread: [...rows.thread], closed: [...closed] }),
	};
}
type Pi = ReturnType<typeof pi>;
const parties = { chat, thread, project };
/** The project is the bot's own: nothing there is copied. */
const exceeds = (p: Pi) => {
	const bot = p.roles("chat");
	return p.roles("thread").some((role, at) => role > bot[at]!);
};
const raises = (p: Pi) => {
	let before = p.roles("thread");
	return () => {
		const now = p.roles("thread");
		assert.ok(
			now.every((role, at) => role <= before[at]!),
			`raised: ${p.show()}`,
		);
		before = now;
	};
};

it("gives a thread what its bot has and never more, at no write", async () => {
	let whole = 0;
	for (let seed = 0; seed < 3_000; seed++) {
		const p = pi(seed);
		p.shuffle();
		p.as(seed % 3 === 0 ? "chat" : "person");
		p.watch(() => assert.ok(!exceeds(p), `more than its bot: ${p.show()}`));
		const { missing, clean } = await copyRoles(p.reads, parties, [], async () => {}, p.ctx);
		assert.ok(clean && !exceeds(p), p.show());
		if (missing.length > 0) continue;
		whole += 1;
		const bot = p.roles("chat");
		const inProject = p.places.findIndex(({ id }) => id === project);
		p.roles("thread").forEach((role, at) => {
			if (at !== inProject) assert.equal(role, bot[at], `less, and not said: ${p.show()}`);
		});
	}
	assert.ok(whole > 500, `${whole}`);
});

it("lowers it to what the bot has left, and raises nothing on the way", async () => {
	let waits = 0;
	for (let seed = 0; seed < 3_000; seed++) {
		const p = pi(seed);
		p.shuffle();
		const copied = await copyRoles(p.reads, parties, [], async () => {}, p.ctx);
		p.shuffle();
		// What it set itself while it was Admin.
		for (const { id } of p.places)
			if (p.pick(8) === 0 && p.roles("thread")[p.places.findIndex((each) => each.id === id)] === 4)
				p.rows.thread.set(id, { role: RANKS[p.pick(RANKS.length)]!, by: "thread" });
		p.watch(raises(p));
		// The thread first gives up itself what it may; a person takes the rest.
		p.as("thread");
		const own = await lower(p.reads, parties, copied.given, p.ctx);
		assert.equal(own.clean, !exceeds(p), p.show());
		p.as("person");
		const { clean } = await lower(p.reads, parties, own.given, p.ctx);
		assert.equal(clean, !exceeds(p), p.show());
		if (!clean) waits += 1;
		if (p.closed.size === 0) assert.ok(clean, `could be lowered: ${p.show()}`);
	}
	assert.ok(waits > 0);
});

it("takes back one role or all, and raises nothing on the way", async () => {
	for (let seed = 0; seed < 3_000; seed++) {
		const p = pi(seed);
		p.shuffle();
		await copyRoles(p.reads, parties, [], async () => {}, p.ctx);
		p.watch(raises(p));
		const held = p.places.filter(({ id }) => (p.rows.thread.get(id)?.role ?? "none") !== "none");
		const only = p.pick(2) === 0 ? (held[p.pick(held.length || 1)]?.id as WorkspaceId | undefined) : undefined;
		const left = await takeBack(p.reads, parties, only ?? null, p.ctx);
		if (left.length > 0) continue;
		const has = p.roles("thread");
		p.places.forEach(({ id }, at) => {
			if (only === undefined || id === only) assert.equal(has[at], 0, `${only}: ${p.show()}`);
		});
	}
});

it("leaves a role alone that a person gave by hand", async () => {
	const p = pi(1);
	p.closed.clear();
	p.rows.thread.set("p1", { role: "editor", by: "person" });
	const none: readonly Given[] = [];
	assert.deepEqual(await lower(p.reads, parties, none, p.ctx), { given: [], clean: true });
	assert.equal(p.rows.thread.get("p1")?.role, "editor");
	const { clean } = await lower(p.reads, parties, [{ workspace: "p1" as WorkspaceId, role: "editor" }], p.ctx);
	assert.equal(clean, true);
	assert.ok(!exceeds(p));
});
