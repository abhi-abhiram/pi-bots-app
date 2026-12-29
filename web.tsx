// The bots plugin on the page: making a bot, and the topics and memory of a bot's chat.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ForumIcon, NeurologyIcon } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import { composerPart, entryRenderer, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { NewBotRoute, TakenBackEntry, TopicEntry } from "./contract.ts";
import { MemoryView } from "./memory-parts.tsx";
import { messages } from "./messages.ts";
import { NEW_BOT_SECTION, NewBot } from "./new-bot.tsx";
import { MemoryPane, TopicsPane } from "./panes.ts";
import { botsPlugin } from "./plugin.ts";
import {
	MemoryButton,
	NewTopicButton,
	PastTopics,
	PastTopicsButton,
	TakenBackMark,
	TopicMark,
} from "./topic-parts.tsx";

export default defineFacet((_host, self) => {
	self.contribute(CodingRailSections, [NEW_BOT_SECTION]);
	modalRouteView(self, { id: NewBotRoute, component: NewBot });
	composerPart(self, { slot: "footer", part: botsPlugin.id("new-topic"), component: NewTopicButton });
	composerPart(self, { slot: "footer", part: botsPlugin.id("past-topics"), component: PastTopicsButton });
	composerPart(self, { slot: "footer", part: botsPlugin.id("memory"), component: MemoryButton });
	entryRenderer(self, TopicEntry, TopicMark);
	entryRenderer(self, TakenBackEntry, TakenBackMark);
	// Opened by the composer's buttons, which only a bot's chat has.
	self.contribute(SessionParts, [
		sidePart({
			token: TopicsPane,
			title: messages.message("pastTopics"),
			icon: ForumIcon,
			component: PastTopics,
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
