import { cp, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The plugin on its own: the build refuses a `node_modules` with Pi Roam in it, which an installed plugin never has. */
export async function pluginCopy(): Promise<string> {
	const copy = await mkdtemp(join(tmpdir(), "bots-app-"));
	for (const file of await readdir(ROOT))
		if (/\.(ts|tsx|css|json)$/.test(file) && !/^(tsconfig|biome|package-lock)/.test(file))
			await cp(join(ROOT, file), join(copy, file));
	return copy;
}
