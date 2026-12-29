// A bots' repository to test on: Pi with two notes, and Work with none. It uses the real one's `bin/memory`.
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const TOOL = join(homedir(), "Developer", "personal", "pi-bots", "bin", "memory");

/** Makes one and points the plugin at it; the caller removes it. */
export async function botsRepository(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "bots-"));
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
	const write = async (path: string, text: string) => {
		await mkdir(join(root, path, ".."), { recursive: true });
		await writeFile(join(root, path), text);
	};
	await mkdir(join(root, "bin"));
	await cp(TOOL, join(root, "bin", "memory"));
	await write("work/AGENTS.md", "# Work, the work bot\n");
	await write("work/memory/AGENTS.md", "# Work's memory\n\n## Index\n");
	await write("pi/AGENTS.md", "# Pi, the personal bot\n");
	await write("pi/memory/AGENTS.md", "# Pi's memory\n\n## Index\n");
	git("init", "-q");
	git("config", "user.name", "Test");
	git("config", "user.email", "test@example.com");
	git("add", "-A");
	git("commit", "-qm", "Set up");
	const save = (what: string) =>
		execFileSync(join(root, "bin", "memory"), ["save", what], { cwd: join(root, "pi", "memory") });
	await write("pi/memory/running.md", "# Running\n\nRuns on Tuesday.\n");
	await write("pi/memory/tea.md", "Green tea.\n");
	await write(
		"pi/memory/AGENTS.md",
		"# Pi's memory\n\n## Index\n\n- [running.md](running.md): days and shoes\n- [tea.md](tea.md): tea\n",
	);
	save("Running and tea");
	await write("pi/memory/running.md", "# Running\n\nRuns on Sunday.\n");
	save("Runs moved to Sunday");
	process.env.PI_BOTS_FOLDER = root;
	return root;
}
