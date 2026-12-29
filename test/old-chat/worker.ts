import { allow, constant, defineFacet, deny, until } from "@earendil-works/pi-roam/v1";
import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { OldChat } from "./contract.ts";

/** As stored by the plugin before threads were subagents. */
const MARKS = [
	{ kind: "abhi.bots.topic", data: { from: null }, head: "self" },
	{ kind: "abhi.bots.topic", data: { from: "Plan two days in Lisbon" }, head: "self" },
	{ kind: "abhi.bots.taken-back", data: { topic: 1 }, head: "self" },
] as const;

export default defineFacet((host) =>
	host.serve(
		OldChat,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			return {
				cut: async (ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					const chat = (await open.durable.conversation(ROOT_CONVERSATION_ID, ctx))!;
					for (const entry of MARKS) await chat.submit({ type: "write", entry }, ctx);
					return null;
				},
			};
		},
		{ admit: (_params, { kind }) => constant(kind === "server" ? allow({}) : deny("the tests only")) },
	),
);
