// A bot's threads as the page reads them, live: its session's subagents, whoever started them.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useSeen } from "./bots-data.ts";

/** `starting`: its session is being made; `asks`: it waits for something of the person. */
export type ThreadState = "starting" | "working" | "asks" | "new" | "done" | "failed" | "stopped";

export type Thread = {
	readonly conversation: ConversationKey;
	readonly title: string;
	readonly state: ThreadState;
	/** When something last happened in it. */
	readonly at: number;
};

const READ = ["subagents"] as const;

/** The threads not archived, the newest first; `undefined` while they load. */
export function useThreads(session: SessionId): readonly Thread[] | undefined {
	const agent = useSessionAgent(session, READ);
	const seen = useSeen();
	if (agent.kind !== "ready" || seen === undefined) return undefined;
	return agent.held.data.subagents.rows.map(({ conversation, name, run, lastActivityAt: at }) => {
		const looked = seen.find((each) => each.session === session && each.conversation === conversation)?.at ?? 0;
		const ended = run.kind === "idle" ? (at > looked ? "new" : "done") : run.kind;
		return { conversation, title: name, state: ended === "busy" ? "working" : ended, at };
	});
}
