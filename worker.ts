// The topics of a bot's chat, on its session's worker: Durable starts the bot's context at the newest entry with a
// `head`, so beginning a topic is one entry, and everything above it stays in the transcript.
import type { EntryRecord } from "@earendil-works/pi-durable";
import { type Context, defineFacet, invalid, until } from "@earendil-works/pi-roam/v1";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { admitBySessionAccess, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { TakenBackEntry, TopicEntry, Topics } from "./contract.ts";
import { messages } from "./messages.ts";
import { againText, listed, type TopicSpan, titleOf, topicsOf } from "./topics.ts";

export default defineFacet((host) => {
	host.serve(
		Topics,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			const opened = async (ctx: Context) => {
				const { durable } = (await until(harness, (value) => value !== undefined, ctx))!;
				const known = await until(settings, (value) => value?.known === true, ctx);
				const conversation = known?.known ? await durable.conversation(conversationId(known.main), ctx) : undefined;
				if (conversation === undefined) throw invalid("args", "bots: this session has no chat");
				return { durable, conversation };
			};
			const read = async ({ conversation }: Awaited<ReturnType<typeof opened>>, ctx: Context) => {
				const entries: EntryRecord[] = [];
				let cursor: Parameters<typeof conversation.entries>[2];
				do {
					const page = await conversation.entries({ order: "ascending" }, 100, cursor, ctx);
					entries.push(...page.items);
					cursor = page.next;
				} while (cursor !== undefined);
				return entries;
			};
			/** The chat's topics, to begin one; refused while the bot answers, which a new topic would cut off. */
			const idle = async (ctx: Context) => {
				const open = await opened(ctx);
				if ((await open.durable.snapshot(LiveDoc, open.conversation.id, ctx))?.run !== undefined)
					throw invalid("args", "bots: the bot is answering", { message: messages.message("busy") });
				return { conversation: open.conversation, topics: topicsOf(await read(open, ctx)) };
			};
			/** The entry that starts the bot's context anew, with what was said in `topic`, if any. */
			const startsWith = (topic: TopicSpan | undefined) => ({
				head: "self" as const,
				...(topic === undefined
					? {}
					: {
							model: [
								{
									role: "user" as const,
									content: [{ type: "text" as const, text: againText(topic) }],
									timestamp: Date.now(),
								},
							],
						}),
			});
			return {
				list: async ({ query }, ctx) => listed(topicsOf(await read(await opened(ctx), ctx)), query),
				fresh: async (ctx) => {
					const { conversation, topics } = await idle(ctx);
					if (topics.at(-1)?.said.length === 0) return null;
					const entry = { kind: TopicEntry.kind, data: { from: null }, ...startsWith(undefined) };
					await conversation.submit({ type: "write", entry }, ctx);
					return null;
				},
				back: async (ctx) => {
					const { conversation, topics } = await idle(ctx);
					const [before, last] = topics.slice(-2);
					if (before === undefined || last === undefined || last.said.length > 0)
						throw invalid("args", "bots: no empty topic", { message: messages.message("begun") });
					const entry = { kind: TakenBackEntry.kind, data: { topic: last.id }, ...startsWith(before) };
					await conversation.submit({ type: "write", entry }, ctx);
					return null;
				},
				again: async ({ topic: id }, ctx) => {
					const { conversation, topics } = await idle(ctx);
					const topic = topics.find((each) => each.id === id && each.said.length > 0);
					if (topic === undefined)
						throw invalid("args", `bots: no topic ${id}`, { message: messages.message("gone") });
					const entry = { kind: TopicEntry.kind, data: { from: titleOf(topic) }, ...startsWith(topic) };
					await conversation.submit({ type: "write", entry }, ctx);
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(Topics) },
	);
});
