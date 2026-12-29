// The bots plugin on the page: its app, and the button in the coding app's sidebar that opens it.
import { ButtonLink } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, GroupIcon, useLinkHref, useMessages } from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { BotsAppView } from "./bots-app.tsx";
import { BotsApp } from "./contract.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";
import { botsRoute } from "./route.ts";

function SidebarBots() {
	const { t } = useMessages(messages);
	const href = useLinkHref()(`/?app=${BotsApp}`);
	return (
		<ButtonLink hierarchy="tertiary" iconStart={<GroupIcon />} href={href}>
			{t("title")}
		</ButtonLink>
	);
}

export default defineFacet((_host, self) => {
	appView(self, {
		id: BotsApp,
		title: messages.message("title"),
		icon: GroupIcon,
		component: BotsAppView,
		route: botsRoute,
	});
	self.contribute(CodingRailSections, [
		{ slot: "header", part: botsPlugin.id("open"), order: 4, component: SidebarBots },
	]);
	self.contribute(Translations, messages.translations);
});
