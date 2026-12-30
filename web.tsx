// The bots plugin on the page: making a bot, its threads and its memory.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	Components,
	componentOf,
	ForumIcon,
	NeurologyIcon,
	pageHold,
	SmartToyIcon,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections, CodingScreenTitle } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import {
	type ComposerButtonProps,
	composerPart,
	entryRenderer,
	SessionParts,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { NewBotRoute, TakenBackEntry, TopicEntry } from "./contract.ts";
import { BotMention, CopyEntry, CopyNoteEntry, CopyResultEntry } from "./copies-contract.ts";
import { AskBot, BOT_MENTION, CopyNoteLine, CopyResult, CopyTabName, CopyView, copyRoute } from "./copies-parts.tsx";
import { FacesHold, ScreenTitle } from "./face.tsx";
import { DayEntry, SaveEntry } from "./fresh-contract.ts";
import { DayMark, SaveMark } from "./fresh-parts.tsx";
import { MemoryButton, MemoryView } from "./memory-parts.tsx";
import { messages } from "./messages.ts";
import { NEW_BOT_SECTION, NewBot } from "./new-bot.tsx";
import { AttachedPane, CopyPane, MemoryPane, ThreadsPane } from "./panes.ts";
import { botsPlugin } from "./plugin.ts";
import { AttachedTabName, AttachedView, attachedRoute, SessionsButton } from "./sessions-list.tsx";
import { FromChatNote, ResultMark, StartThreadButton, TakenBackMark, ThreadCard, TopicMark } from "./thread-parts.tsx";
import { THREADS_SECTION } from "./thread-rail.tsx";
import { FromChatEntry, ThreadEntry, ThreadResultEntry } from "./threads-contract.ts";
import { ThreadsButton, ThreadsPanel } from "./threads-panel.tsx";

/** One part: a phone shows two and folds the rest into a menu, an empty one in a chat that is no bot's. */
function ListButtons(props: ComposerButtonProps) {
	return (
		<>
			<SessionsButton {...props} />
			<ThreadsButton {...props} />
		</>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(CodingRailSections, [NEW_BOT_SECTION, THREADS_SECTION]);
	pageHold(self, FacesHold);
	self.contribute(Components, [componentOf(CodingScreenTitle, ScreenTitle, { replaces: true })]);
	modalRouteView(self, { id: NewBotRoute, component: NewBot });
	mentionType(self, BotMention, BOT_MENTION);
	composerPart(self, { slot: "controls", part: botsPlugin.id("ask-bot"), component: AskBot });
	composerPart(self, { slot: "controls", part: botsPlugin.id("start-thread"), component: StartThreadButton });
	composerPart(self, { slot: "footer", part: botsPlugin.id("all-threads"), component: ListButtons });
	composerPart(self, { slot: "footer", part: botsPlugin.id("memory"), component: MemoryButton });
	entryRenderer(self, ThreadEntry, ThreadCard);
	entryRenderer(self, ThreadResultEntry, ResultMark);
	entryRenderer(self, FromChatEntry, FromChatNote);
	entryRenderer(self, CopyEntry, ResultMark);
	entryRenderer(self, CopyResultEntry, CopyResult);
	entryRenderer(self, CopyNoteEntry, CopyNoteLine);
	entryRenderer(self, SaveEntry, SaveMark);
	entryRenderer(self, DayEntry, DayMark);
	entryRenderer(self, TopicEntry, TopicMark);
	entryRenderer(self, TakenBackEntry, TakenBackMark);
	self.contribute(SessionParts, [
		sidePart({
			token: CopyPane,
			title: messages.message("copy"),
			icon: SmartToyIcon,
			component: CopyView,
			route: copyRoute,
			opens: "open",
			tabs: "each",
			tabName: CopyTabName,
		}),
		sidePart({
			token: AttachedPane,
			title: messages.message("aSession"),
			icon: ForumIcon,
			component: AttachedView,
			route: attachedRoute,
			opens: "open",
			tabs: "each",
			tabName: AttachedTabName,
		}),
		// Opened by the composer's buttons, which only a bot's chat has.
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
