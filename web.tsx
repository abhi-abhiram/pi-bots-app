// The bots plugin on the page: the bots in the coding app's sidebar, and a bot's panel over any page.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { modalRouteView } from "@earendil-works/pi-roam/v1/web/kit";
import { BotPanel } from "./bot-panel.tsx";
import { botRoute } from "./bots-data.ts";
import { BOTS_SECTION } from "./bots-section.tsx";
import { BotPanelRoute } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(CodingRailSections, [BOTS_SECTION]);
	modalRouteView(self, { id: BotPanelRoute, component: BotPanel, route: botRoute });
	self.contribute(Translations, messages.translations);
});
