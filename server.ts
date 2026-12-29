// The bots plugin on the server: the bots and their memory for the Pi's owners, and which project each bot's chats are in.
import { arr, defineFacet, method, obj, str, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { admitOwner, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { Bots, Chats } from "./contract.ts";
import { forgetNote, listBots, readMemory, undoSave, writeNote } from "./folder.ts";
import { botsPlugin } from "./plugin.ts";

const Projects = arr(obj({ bot: str(), project: str<WorkspaceId>() }));

const Stored = botsPlugin.document("projects", {
	version: 1,
	schema: obj({ projects: Projects }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ projects: [] }),
});

/** Which project each bot's chats are in. Server only; it checks no caller. */
const ProjectStore = botsPlugin.local("project-store", {
	version: 1,
	params: {},
	members: { projects: Projects, setProject: method(obj({ bot: str(), project: str<WorkspaceId>() })) },
});

export default defineFacet((host) => {
	host.serve(ProjectStore, (_params, self) => {
		const stored = self.document(Stored);
		return {
			projects: self.derive([stored], ([{ projects }]) => projects),
			setProject: async ({ bot, project }, ctx) => {
				await stored.change((draft) => {
					draft.projects = [...draft.projects.filter((each) => each.bot !== bot), { bot, project }];
				}, ctx);
				return null;
			},
		};
	});
	serveSelections(host, [Chats]);
	host.serve(
		Bots,
		(_params, _principal, _admitted, self) => {
			const store = self.get(ProjectStore, {});
			const done = async (change: Promise<void>): Promise<null> => {
				await change;
				return null;
			};
			return {
				list: async () => {
					const projects = new Map(store.projects.value.map(({ bot, project }) => [bot, project]));
					return (await listBots()).map((bot) => {
						const project = projects.get(bot.id);
						return project === undefined ? bot : { ...bot, project };
					});
				},
				setProject: (args, ctx) => store.setProject(args, ctx),
				memory: ({ bot }) => readMemory(bot),
				write: ({ bot, note, was, text }) => done(writeNote(bot, note, was, text)),
				forget: ({ bot, note }) => done(forgetNote(bot, note)),
				undo: ({ bot, commit }) => done(undoSave(bot, commit)),
			};
		},
		{ admit: admitOwner },
	);
});
