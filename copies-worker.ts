// A bot's copies on the sessions' workers: a copy's rules and the tool it hands its result in with, and the entries the
// server puts in a chat.
import {
	allow,
	constant,
	contribute,
	deny,
	described,
	type FacetHost,
	invalid,
	type JsonValue,
	obj,
	opt,
	type PiRoamPrincipal,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	defineDocFamily,
	defineExtension,
	type Extension,
	section,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	HarnessPlugins,
	type KnownSettings,
	SessionHarness,
	SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { BotMention, CopySide, CopyWork, REMEMBER_MAX, RESULT_MAX } from "./copies-contract.ts";
import { botsPlugin } from "./plugin.ts";

const FINISH = "finish_task";

/** What a copy is told; it stands above its bot's own instructions, which speak of the bot's one long chat. */
const RULES = `You are a copy of the bot your instructions describe, started for one task: the person's message in this session. The bot itself goes on in its own chat and sees nothing of this one. Where your instructions speak of your chat with the person, these rules come first.

- Do this task and nothing else. Read the bot's memory as your instructions say, but change nothing in the bot's folders and save nothing there: the bot and other copies use them at the same time. What the bot should remember goes in \`remember\` of ${FINISH}.
- Files you make go where the task says, else in a new folder under /tmp, never in the folder you start in.
- Work on a project (a task, a fix, a review) is not done here, as the person may want to talk about it for longer. Go on in the session of that project already on this work, else open one there, as your instructions say. Give it a brief: what the person asked, in their words, what you know and what you only guess. Don't wait for it. Then call ${FINISH} with that session's name, its project and what you gave it. If you can't open or reach one, say so here and stop; don't do the work instead. A question you can answer by looking is no such work: answer it.
- Start no other bot, no copy, and no session for anything else. A helper (subagent) is fine.
- When the task is resolved, call ${FINISH} with the whole result, once. That puts the result in the chat the task came from and closes this session, so whatever you only write here is lost to that chat.
- When you need an answer, a decision or access from the person, or can't do the task, don't call ${FINISH}. Say so here and stop: the session then stays open, and the person answers you here.`;

/** What was written for a request, so that one asked again writes nothing. */
const WrittenDoc = defineDocFamily<{ done: boolean }, null>({
	kind: botsPlugin.id("copy-written"),
	version: 1,
	scope: "session",
	family: true,
	initial: () => ({ done: false }),
	checkpointWhen: () => true,
});

export function serveCopySide(host: FacetHost<PiRoamPrincipal>): void {
	const equipped = Promise.withResolvers<void>();
	contribute(host, botsPlugin.id("copies"), (self) => {
		const { host: worker, session } = self.registry(WorkerRuntime).value;
		const { copy } = self.get(CopyWork, { session });
		const finish = defineTool({
			name: FINISH,
			direct: true,
			scope: "main",
			// Not from a script, whose call can't end the run.
			callers: ["model"],
			replay: "safe",
			description:
				"Hands in the result of your task, once it is resolved. The result goes to the chat the task came from, then this session closes. Never for a question or for a task you could not do.",
			parameters: obj({
				result: described(
					str({ min: 1, max: RESULT_MAX }),
					"The whole answer to the task in Markdown, for the person: all they need, as they see nothing else of this session.",
				),
				remember: opt(
					described(
						str({ min: 1, max: REMEMBER_MAX }),
						"What the bot should save to its memory from this: a decision, a preference, progress. Left out for nothing.",
					),
				),
			}),
			execute: async (args, _api, context) => {
				await worker.root(async (root) => (await root.get(CopyWork, { session })).finish(args, root), context);
				return {
					output: [{ type: "text", text: "Handed in. This session closes now." }],
					control: { terminate: true },
				};
			},
		});
		const equipment = defineExtension({
			name: botsPlugin.id("copy"),
			tools: [finish],
			sections: [section("bot_copy", () => RULES)],
		});
		const given = self.writable<readonly Extension[]>([]);
		self.contribute(HarnessPlugins, given);
		self.onLive(async (ctx) => {
			await until(copy, (is) => is === true, ctx);
			given.set([equipment]);
			equipped.resolve();
		});
	});
	contribute(host, botsPlugin.id("bot-mention"), (self) =>
		mentionExpander(self, BotMention, {
			ids: ({ bot }) => [["bot", bot]],
			available: () => ({ kind: "readable" }),
			expand: async ({ bot }) => ({
				kind: "expanded",
				attributes: [],
				content: [
					{
						type: "text",
						text: `One of the person's bots, "${bot}", named here only. It was not asked anything: for that, the person's message begins with it.`,
					},
				],
			}),
		}),
	);
	host.serve(
		CopySide,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			return {
				ready: async (_args, ctx) => {
					await (await until(harness, (value) => value !== undefined, ctx))!.ready(ctx);
					await Promise.race([
						equipped.promise,
						new Promise<never>((_, fail) =>
							ctx.abortSignal?.addEventListener("abort", () => fail(ctx.abortSignal?.reason), { once: true }),
						),
					]);
					return null;
				},
				write: async ({ request, conversation, kind, data, text }, ctx) => {
					const open = (await until(harness, (value) => value !== undefined, ctx))!;
					const known = (await until(settings, (now) => now?.known === true, ctx)) as KnownSettings;
					const chat = await open.durable.conversation(conversationId(conversation ?? known.main), ctx);
					if (open.closing || known.ended || chat === undefined)
						throw invalid("args", "bots: this chat has ended");
					await open.durable.commit(async (tx) => {
						const written = await tx.doc(WrittenDoc, request, null);
						if (written.done) return;
						written.done = true;
						const model = [
							{ role: "user" as const, content: [{ type: "text" as const, text }], timestamp: Date.now() },
						];
						// As this plugin's own server code gave it.
						await chat.admit(tx, { type: "write", entry: { kind, data: data as JsonValue, model } });
					}, ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("bots: through the server only")),
		},
	);
}
