// What a bot's chat holds since it last started afresh, and the texts of a fresh start.
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { AssistantEntry, type EntryRecord, UserEntry } from "@earendil-works/pi-roam/v1/worker";
import { SaveEntry } from "./fresh-contract.ts";
import { startOf } from "./threads-contract.ts";

/** The most of a card or a thread's report passed on, and of how many. */
const NEWS_MAX = 4_000;
const NEWS_COUNT = 10;

/** Whether `entry` is something said to the bot, by anyone but this plugin's own request to save. */
const isSaid = (entry: EntryRecord): boolean =>
	entry.kind !== SaveEntry.kind && (inputAuthor(entry) !== undefined || UserEntry.is(entry));

/** Whether nothing before `entry` matters: the bot's context begins there, or it is the last thing said to it. */
export const isBound = (entry: EntryRecord): boolean => entry.head === entry.id || isSaid(entry);

export type Since = {
	/** Whether anything was said since the last fresh start. */
	readonly said: boolean;
	/** When someone, the bot included, last said something. */
	readonly at: number;
	/** What was posted for the bot to read after that and got no answer, such as the day's brief. */
	readonly news: readonly string[];
};

/** Reads `entries`, oldest first, from the newest bound on. The bot's work on saving is no talk. */
export function sinceOf(entries: readonly EntryRecord[]): Since {
	let said = false;
	let saving = false;
	let at = 0;
	let news: string[] = [];
	for (const entry of entries) {
		const message = entry.model?.[0];
		if (entry.kind === SaveEntry.kind) saving = true;
		else if (isSaid(entry) || (AssistantEntry.is(entry) && !saving)) {
			said ||= isSaid(entry);
			saving = false;
			at = Math.max(at, message?.timestamp ?? 0);
			news = [];
		} else if (entry.head === undefined && message?.role === "user") news.push(textOf(message.content));
	}
	return { said, at, news: news.slice(-NEWS_COUNT).map((text) => startOf(text, NEWS_MAX)) };
}

/** The words of a message's content. */
export const textOf = (content: string | readonly { readonly type: string; readonly text?: string }[]): string =>
	typeof content === "string"
		? content
		: content.flatMap((part) => (part.type === "text" ? [part.text ?? ""] : [])).join("");

const NOT_SAVED = "Not saved:";

/** Whether an answer to `SAVE_TEXT` says that something could not be saved, or says nothing. */
export const failedToSave = (answer: string): boolean => answer.trim() === "" || /^\W*not saved\b/i.test(answer);

export const SAVE_TEXT = `The daily fresh start of this chat, which the person switched on. After your answer you no longer see what was said here before. Nobody waits for you: keep it short, begin no other work and start no helper.

1. Save to your memory, as your AGENTS.md says, what will matter later and isn't there yet: decisions, preferences, progress, unfinished work. If all of it is there, save nothing. Leave a tidy-up that is due for later.
2. Then answer with only what is still open, in at most 120 words, for yourself to go on from: what, where it stands, what comes next. With nothing open, answer "Nothing open."

If you could not save something, answer only "${NOT_SAVED} <why>". Then the chat stays as it is.
If a message of the person's comes after this one, leave this and answer them.`;

/** What the bot's new context begins with. */
export function dayText(day: string, open: string, news: readonly string[]): string {
	const posted =
		news.length === 0
			? ""
			: `\n\nPosted here since the last message, not answered yet:\n\n<posted>\n${news.join("\n\n")}\n</posted>`;
	return `A new day in this chat: ${day}. What was said before is no longer in front of you, but nothing is deleted: your memory folder has what matters, and pi__context__tools finds the messages themselves. For your information; don't answer this.\n\nWhat you wrote down as still open:\n\n<open>\n${open.trim()}\n</open>${posted}`;
}
