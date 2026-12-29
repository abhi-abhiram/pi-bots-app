// The bots plugin on the page: making a bot, its threads and its memory.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { NeurologyIcon } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import { composerPart, entryRenderer, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { NewBotRoute, TakenBackEntry, TopicEntry } from "./contract.ts";
import { MemoryButton, MemoryView } from "./memory-parts.tsx";
import { messages } from "./messages.ts";
import { NEW_BOT_SECTION, NewBot } from "./new-bot.tsx";
import { MemoryPane } from "./panes.ts";
import { botsPlugin } from "./plugin.ts";
import { ResultMark, StartThreadButton, TakenBackMark, ThreadCard, TopicMark } from "./thread-parts.tsx";
import { THREADS_SECTION } from "./thread-rail.tsx";
import { ThreadEntry, ThreadResultEntry } from "./threads-contract.ts";

export default defineFacet((_host, self) => {
	self.contribute(CodingRailSections, [NEW_BOT_SECTION, THREADS_SECTION]);
	modalRouteView(self, { id: NewBotRoute, component: NewBot });
	composerPart(self, { slot: "controls", part: botsPlugin.id("start-thread"), component: StartThreadButton });
	composerPart(self, { slot: "footer", part: botsPlugin.id("memory"), component: MemoryButton });
	entryRenderer(self, ThreadEntry, ThreadCard);
	entryRenderer(self, ThreadResultEntry, ResultMark);
	entryRenderer(self, TopicEntry, TopicMark);
	entryRenderer(self, TakenBackEntry, TakenBackMark);
	// Opened by the composer's button, which only a bot's chat has.
	self.contribute(SessionParts, [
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
