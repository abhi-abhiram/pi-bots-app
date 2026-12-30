// When a bot's chat starts afresh: the rules, from the stored row and the time alone.

/** The person's zone. The server's clock is UTC, so its own zone is never used. */
export const DEFAULT_ZONE = "Asia/Kolkata";
/** Before the daily brief of the Goals plugin, at 08:00. */
export const DEFAULT_AT = "07:30";

/** How long nobody may have said anything in the chat. */
export const QUIET_MS = 30 * 60_000;
/** The runs a day may cost, and the time between them. */
export const TRIES = 2;
export const RETRY_MS = 60 * 60_000;

const DAY_MS = 24 * 60 * 60_000;

/** `day`: the last day that is settled, as `2026-12-31`. `tries`: those made for a day that isn't yet. */
export type FreshRow = {
	readonly on: boolean;
	readonly at: string;
	readonly timeZone: string;
	readonly day: string;
	readonly tries: { readonly day: string; readonly count: number; readonly last: number };
};

/** Whether `zone` is a time zone. */
export function isZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

/** Whether `at` is a time of day, as `07:30`: with two digits each, times compare as text. */
export const isTime = (at: string): boolean => /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(at);

/** The day in `zone` whose `at` (`07:30`) passed last. */
export function dayDue(now: number, at: string, zone: string): string {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		hourCycle: "h23",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	}).formatToParts(now);
	const part = (type: string) => parts.find((each) => each.type === type)!.value;
	const day = `${part("year")}-${part("month")}-${part("day")}`;
	if (`${part("hour")}:${part("minute")}` >= at) return day;
	return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

/** A chat's row before anything was stored: its first fresh start is at the next `at`, never at once. */
export function newRow(now: number): FreshRow {
	const day = dayDue(now, DEFAULT_AT, DEFAULT_ZONE);
	return { on: true, at: DEFAULT_AT, timeZone: DEFAULT_ZONE, day, tries: { day, count: 0, last: 0 } };
}

/**
 * What the chat's worker says: `done`, it started afresh for that day; `nothing` was said since it last did; `busy`, not
 * now; `started`, the bot is saving; `ended`, it saves no more and did not start afresh.
 */
export type Answer = "done" | "nothing" | "busy" | "started" | "ended";

/** Asks the chat for day `day`. `attempt`: the number of the try it may begin; `null`: none, only tell. */
export type Ask = (asked: { readonly day: string; readonly attempt: number | null }) => Promise<Answer>;

/** What to keep of one look at a chat; nothing when nothing changed. */
export async function look(row: FreshRow, now: number, ask: Ask): Promise<Pick<FreshRow, "day" | "tries"> | undefined> {
	const day = dayDue(now, row.at, row.timeZone);
	// Compared as days: a change to a later time or another zone never brings a day back.
	if (!row.on || row.day >= day) return undefined;
	const tries = row.tries.day === day ? row.tries : { day, count: 0, last: 0 };
	const may = tries.count < TRIES && now - tries.last >= RETRY_MS;
	const answer = await ask({ day, attempt: may ? tries.count + 1 : null });
	if (answer === "started") return { day: row.day, tries: { day, count: tries.count + 1, last: now } };
	if (answer === "done" || answer === "nothing" || (answer === "ended" && tries.count >= TRIES)) return { day, tries };
	return undefined;
}
