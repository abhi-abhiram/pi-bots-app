// The bots plugin on the page: making a bot, its threads and its memory.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ForumIcon, NeurologyIcon } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import { composerPart, entryRenderer, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { AccessButton, AccessDialog, accessRoute, HeldNote } from "./access-parts.tsx";
import { NewBotRoute, TakenBackEntry, ToProjectRoute, TopicEntry } from "./contract.ts";
import { MemoryButton, MemoryView } from "./memory-parts.tsx";
import { messages } from "./messages.ts";
import { NEW_BOT_SECTION, NewBot } from "./new-bot.tsx";
import { MemoryPane, ThreadsPane } from "./panes.ts";
import { botsPlugin } from "./plugin.ts";
import { ToProject, ToProjectButton, toProjectRoute } from "./project-parts.tsx";
import {
	AccessRoute,
	ThreadAskEntry,
	ThreadBackEntry,
	ThreadCardEntry,
	ThreadLineEntry,
	ThreadMovedEntry,
	ThreadStayedEntry,
} from "./sessions-contract.ts";
import { AskNote, BackMark, LineCard, MovedCard, OldMovedCard, SessionCard, StayedMark } from "./sessions-parts.tsx";
import { FromChatNote, ResultMark, StartThreadButton, TakenBackMark, ThreadCard, TopicMark } from "./thread-parts.tsx";
import { THREADS_SECTION } from "./thread-rail.tsx";
import { FromChatEntry, OldBackEntry, OldMovedEntry, ThreadEntry, ThreadResultEntry } from "./threads-contract.ts";
import { ThreadsButton, ThreadsPanel } from "./threads-panel.tsx";

export default defineFacet((_host, self) => {
	self.contribute(CodingRailSections, [NEW_BOT_SECTION, THREADS_SECTION]);
	modalRouteView(self, { id: NewBotRoute, component: NewBot });
	modalRouteView(self, { id: ToProjectRoute, component: ToProject, route: toProjectRoute });
	composerPart(self, { slot: "controls", part: botsPlugin.id("start-thread"), component: StartThreadButton });
	composerPart(self, { slot: "footer", part: botsPlugin.id("all-threads"), component: ThreadsButton });
	composerPart(self, { slot: "footer", part: botsPlugin.id("memory"), component: MemoryButton });
	modalRouteView(self, { id: AccessRoute, component: AccessDialog, route: accessRoute });
	composerPart(self, { slot: "controls", part: botsPlugin.id("held"), component: HeldNote });
	composerPart(self, { slot: "footer", part: botsPlugin.id("access"), component: AccessButton });
	composerPart(self, { slot: "footer", part: botsPlugin.id("to-project"), component: ToProjectButton });
	entryRenderer(self, ThreadCardEntry, SessionCard);
	entryRenderer(self, ThreadLineEntry, LineCard);
	entryRenderer(self, ThreadAskEntry, AskNote);
	entryRenderer(self, ThreadMovedEntry, MovedCard);
	entryRenderer(self, ThreadBackEntry, BackMark);
	entryRenderer(self, OldMovedEntry, OldMovedCard);
	entryRenderer(self, OldBackEntry, BackMark);
	entryRenderer(self, ThreadStayedEntry, StayedMark);
	entryRenderer(self, ThreadEntry, ThreadCard);
	entryRenderer(self, ThreadResultEntry, ResultMark);
	entryRenderer(self, FromChatEntry, FromChatNote);
	entryRenderer(self, TopicEntry, TopicMark);
	entryRenderer(self, TakenBackEntry, TakenBackMark);
	// Opened by the composer's buttons, which only a bot's chat has.
	self.contribute(SessionParts, [
		sidePart({
			token: ThreadsPane,
			title: messages.message("threads"),
			icon: ForumIcon,
			component: ThreadsPanel,
			opens: "open",
		}),
		sidePart({
			token: MemoryPane,
			title: messages.message("memory"),
			icon: NeurologyIcon,
			component: MemoryView,
			opens: "open",
		}),
	]);
	self.contribute(Translations, messages.translations);
});
