// Notes the sessions an agent opens or gives work to, on the chat's worker, as its calls succeed. The tools stay their
// plugins'.
import {
	agentTool,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	defineExtension,
	type JsonObject,
	type ToolRegistration,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { AttachWork } from "./attached.ts";
import { botsPlugin } from "./plugin.ts";

const MAKE = agentTool(SessionWorkspace.name, "make");
/** By its name: this plugin does without the one that has it. */
const SEND = "pi__agent_to_agent__messages__send";

type Found = (args: unknown, answer: JsonObject) => unknown;

export function noteAttached(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, botsPlugin.id("attached"), (self) => {
		const { host: worker, session: chat } = self.registry(WorkerRuntime).value;
		const noting =
			(found: Found) =>
			(tool: ToolRegistration): ToolRegistration => ({
				...tool,
				execute: async (args, api, context) => {
					const result = await tool.execute(args, api, context);
					const answer =
						result.kind === undefined && result.isError !== true ? result.structuredOutput : undefined;
					const session = answer === undefined ? undefined : found(args, answer as JsonObject);
					if (typeof session !== "string") return result;
					try {
						const attached = {
							session: session as SessionId,
							conversation: conversationKey(api.conversationId),
						};
						await worker.root(
							async (root) => (await root.get(AttachWork, { session: chat })).attach(attached, root),
							context,
						);
					} catch (error) {
						// The session is opened, the message sent: only the list lacks it.
						if (context.abortSignal?.aborted !== true)
							reportError("bots: a session was not noted for the list", error, context);
					}
					return result;
				},
			});
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: botsPlugin.id("attached"),
				wraps: [
					{ kind: "tool", tool: MAKE, wrap: noting((_args, { session }) => session) },
					// A reply gives no work: that session wrote first.
					{
						kind: "tool",
						tool: SEND,
						wrap: noting((args, { as }) =>
							as === "message" ? (args as { readonly session?: unknown }).session : undefined,
						),
					},
				],
			}),
		]);
	});
}
