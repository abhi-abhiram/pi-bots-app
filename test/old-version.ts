// The version of the plugin that is live, in which a topic moved to a thread beside the chat, for tests of the update from
// it. It is taken from the repository's history: the commit is on the branch feat/bot-thread-move.
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Bots } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const COMMIT = "fd95c6e96ad84e3536ce419a3135af3b2391531b";

/** Why the tests of the update can't run here; `false` where they can. */
export const noOldVersion = (() => {
	try {
		execFileSync("git", ["cat-file", "-e", `${COMMIT}^{commit}`], { cwd: ROOT, stdio: "ignore" });
		return false;
	} catch {
		return `needs commit ${COMMIT}: git fetch origin feat/bot-thread-move`;
	}
})();

/** A plugin folder that holds the old version, and this one after `update`. */
export async function oldVersion() {
	const old = await mkdtemp(join(tmpdir(), "bots-old-"));
	const live = await mkdtemp(join(tmpdir(), "bots-live-"));
	const archive = execFileSync("git", ["archive", COMMIT], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
	execFileSync("tar", ["x", "-C", old], { input: archive });
	await symlink(join(ROOT, "node_modules"), join(old, "node_modules"));
	const put = async (from: string) => {
		for (const file of await readdir(live)) await rm(join(live, file), { recursive: true });
		for (const file of await readdir(from))
			if (/\.(ts|tsx|css|json)$/.test(file) && !/^(tsconfig|biome|package-lock)/.test(file))
				await cp(join(from, file), join(live, file));
	};
	await put(old);
	// Its contract had an undo by the thread's conversation.
	const contract = (await import(join(old, "contract.ts"))) as { readonly Bots: typeof Bots };
	return {
		live,
		OldBots: contract.Bots,
		update: () => put(ROOT),
		close: async () => {
			await rm(old, { recursive: true, force: true });
			await rm(live, { recursive: true, force: true });
		},
	};
}
