// Work a bot's thread, or its main chat, handed to a session of its own: its card and its result, in the conversation
// that asked.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { botsPlugin } from "./plugin.ts";

/** Where the work went to `session`. */
export const HandoffEntry = botsPlugin.entry<{ session: SessionId; name: string }>("handoff");

export type HandoffEnd = "answered" | "failed" | "stopped" | "lost";
export type HandoffResult = { session: SessionId | null; name: string; end: HandoffEnd; text: string };
/** What came of it: an input to the conversation that asked, or a line in its transcript where that is archived. */
export const HandoffResultEntry = botsPlugin.entry<HandoffResult>("handoff-result");
