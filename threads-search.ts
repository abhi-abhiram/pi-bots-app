// Searching what was said in a bot's threads, on its session's worker: Pi Roam's own index of the session's messages,
// asked once for each thread.
import { type FacetHost, type PiRoamPrincipal, until, withCancel } from "@earendil-works/pi-roam/v1";
import { SearchHistory } from "@earendil-works/pi-roam/v1/search";
import { admitBySessionAccess, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { type ThreadHit, ThreadSearch } from "./threads-contract.ts";

/** How long the index has: with the search plugin off, nothing would ever answer. */
const WAIT_MS = 3_000;

/** `typed` as the index takes it: every word, the last one as the start of one, since it may still be typed. */
const terms = (typed: string): string => {
	const words = typed.replaceAll('"', " ").trim();
	return /[\p{L}\p{N}]$/u.test(words) ? `${words}*` : words;
};

export function serveThreadSearch(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		ThreadSearch,
		(_params, _principal, _admitted, self) => {
			const settings = self.registry(SessionSettings);
			const runtime = self.registry(WorkerRuntime);
			return {
				search: async ({ query }, ctx) => {
					// The index refuses a query without a word in it.
					if (!/[\p{L}\p{N}]/u.test(query)) return { hits: [], titlesOnly: false };
					const known = await until(settings, (now) => now?.known === true, ctx);
					const threads = known?.known
						? [...known.conversations].filter(([, { name }]) => name !== undefined)
						: [];
					const { context, cancel } = withCancel(ctx);
					const timer = setTimeout(() => cancel(new Error("bots: no search index")), WAIT_MS);
					try {
						// As the worker, which alone may search its session's history.
						return await runtime.value.host.root(async (root) => {
							const index = await root.get(SearchHistory, {});
							const asked = { query: terms(query), limit: 1 };
							const found = await Promise.all(
								threads.map(async ([conversation]): Promise<ThreadHit[]> => {
									const [hit] = (await index.search({ ...asked, conversation }, root)).hits;
									return hit === undefined ? [] : [{ conversation, entry: hit.entry, line: hit.snippet }];
								}),
							);
							return { hits: found.flat(), titlesOnly: false };
						}, context);
					} catch (error) {
						if (ctx.abortSignal?.aborted || context.abortSignal?.aborted !== true) throw error;
						return { hits: [], titlesOnly: true };
					} finally {
						clearTimeout(timer);
					}
				},
			};
		},
		{ admit: admitBySessionAccess(ThreadSearch) },
	);
}
