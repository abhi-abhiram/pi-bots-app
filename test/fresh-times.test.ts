// When a chat starts afresh, with a clock of the test's own; the server's zone is UTC here as on the Pi.
import assert from "node:assert/strict";
import { it } from "node:test";
import { type Answer, dayDue, type FreshRow, isTime, isZone, look, newRow, RETRY_MS } from "../fresh-times.ts";

process.env.TZ = "UTC";
/** A time in Asia/Kolkata. */
const ist = (day: string, time: string) => Date.parse(`${day}T${time}:00+05:30`);
const MINUTE = 60_000;

const row = (over: Partial<FreshRow> = {}): FreshRow => ({ ...newRow(ist("2026-12-30", "12:00")), ...over });

/** Looks each minute from `from` to `to`; what was asked of the chat, by the minute, and the row at the end. */
async function run(start: FreshRow, from: number, to: number, chat: (now: number, attempt: number | null) => Answer) {
	let now = from;
	let kept = start;
	const asked: { at: string; attempt: number | null; answer: Answer }[] = [];
	for (; now <= to; now += MINUTE) {
		const found = await look(kept, now, async ({ attempt }) => {
			const answer = chat(now, attempt);
			asked.push({ at: new Date(now + 5.5 * 60 * MINUTE).toISOString().slice(0, 16), attempt, answer });
			return answer;
		});
		if (found !== undefined) kept = { ...kept, ...found };
	}
	return { asked, row: kept };
}

it("is due at 07:30 in the person's zone, not the server's", () => {
	assert.equal(dayDue(ist("2026-12-31", "07:29"), "07:30", "Asia/Kolkata"), "2026-12-30");
	assert.equal(dayDue(ist("2026-12-31", "07:30"), "07:30", "Asia/Kolkata"), "2026-12-31");
	assert.equal(dayDue(ist("2027-01-01", "00:10"), "07:30", "Asia/Kolkata"), "2026-12-31");
	assert.equal(dayDue(Date.parse("2026-12-31T02:00:00Z"), "07:30", "UTC"), "2026-12-30");
});

it("keeps to the clock on the wall where summer time begins and ends", () => {
	const paris = (utc: string) => dayDue(Date.parse(utc), "07:30", "Europe/Paris");
	assert.equal(paris("2026-03-28T06:29:00Z"), "2026-03-27");
	assert.equal(paris("2026-03-28T06:30:00Z"), "2026-03-28");
	assert.equal(paris("2026-03-29T05:29:00Z"), "2026-03-28");
	assert.equal(paris("2026-03-29T05:30:00Z"), "2026-03-29");
});

it("begins on the next morning for a chat it did not know, on by default", async () => {
	const fresh = newRow(ist("2026-12-30", "12:00"));
	assert.deepEqual([fresh.on, fresh.at, fresh.timeZone, fresh.day], [true, "07:30", "Asia/Kolkata", "2026-12-30"]);
	const { asked } = await run(fresh, ist("2026-12-30", "12:00"), ist("2026-12-31", "07:31"), () => "done");
	assert.deepEqual(
		asked.map(({ at }) => at),
		["2026-12-31T07:30"],
	);
});

it("starts once a day, and is done before the brief at 08:00", async () => {
	let saving = 0;
	const { asked, row: end } = await run(row(), ist("2026-12-31", "07:00"), ist("2027-01-01", "07:00"), () =>
		saving++ === 0 ? "started" : "done",
	);
	assert.deepEqual(
		asked.map(({ at, answer }) => [at.slice(11), answer]),
		[
			["07:30", "started"],
			["07:31", "done"],
		],
	);
	assert.equal(end.day, "2026-12-31");
});

it("waits until the chat is quiet", async () => {
	const quiet = ist("2026-12-31", "09:10");
	const { asked, row: end } = await run(row(), ist("2026-12-31", "07:30"), ist("2026-12-31", "12:00"), (now) =>
		now < quiet ? "busy" : "nothing",
	);
	assert.equal(asked.at(-1)!.at, "2026-12-31T09:10");
	assert.equal(end.tries.count, 0);
	assert.equal(end.day, "2026-12-31");
});

it("asks once more an hour after a save that failed, then leaves it for that day", async () => {
	const failing = (_now: number, attempt: number | null): Answer => (attempt === null ? "ended" : "started");
	const { asked, row: end } = await run(row(), ist("2026-12-31", "07:30"), ist("2027-01-01", "07:29"), failing);
	assert.deepEqual(
		asked.filter(({ attempt }) => attempt !== null).map(({ at, attempt }) => [at.slice(11), attempt]),
		[
			["07:30", 1],
			["08:30", 2],
		],
	);
	assert.equal(end.day, "2026-12-31");
	const next = await run(end, ist("2027-01-01", "07:30"), ist("2027-01-01", "07:30"), failing);
	assert.equal(next.asked[0]!.attempt, 1);
	assert.equal(RETRY_MS, 60 * MINUTE);
});

it("does it once when the Pi was down at that time, however many days", async () => {
	const { asked, row: end } = await run(row(), ist("2027-01-03", "15:00"), ist("2027-01-04", "07:00"), () => "done");
	assert.deepEqual(
		asked.map(({ at }) => at),
		["2027-01-03T15:00"],
	);
	assert.equal(end.day, "2027-01-03");
});

it("asks nothing while it is off", async () => {
	const { asked } = await run(
		row({ on: false }),
		ist("2026-12-31", "07:00"),
		ist("2027-01-02", "07:00"),
		() => "done",
	);
	assert.deepEqual(asked, []);
});

it("brings no day back when its time or zone changes", async () => {
	const done = row({ day: "2026-12-31", at: "09:00" });
	const { asked } = await run(done, ist("2026-12-31", "08:00"), ist("2027-01-01", "08:59"), () => "done");
	assert.deepEqual(asked, []);
	const west = await run(
		{ ...done, timeZone: "America/New_York" },
		ist("2026-12-31", "10:00"),
		ist("2026-12-31", "23:00"),
		() => "done",
	);
	assert.deepEqual(west.asked, []);
});

it("knows times and zones", () => {
	assert.deepEqual(["07:30", "23:59", "7:30", "24:00", "07:60"].map(isTime), [true, true, false, false, false]);
	assert.deepEqual(["Asia/Kolkata", "UTC", "India"].map(isZone), [true, true, false]);
});
