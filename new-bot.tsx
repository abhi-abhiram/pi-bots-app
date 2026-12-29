// Making a bot: a name, then its chat. Offered in the sidebar until there is one, and always in the command menu.
import { Button, Input, Modal, Stack, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	type Command,
	ErrorLine,
	type Held,
	navigate,
	useAction,
	useCommand,
	useHeld,
	useLinks,
	useMessages,
	useRolePlaces,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import type { CodingRailSection } from "@earendil-works/pi-roam/v1/web/coding";
import {
	CommandScopeProvider,
	type ModalRouteProps,
	useModalRouteHref,
	useOverlayCommandScope,
} from "@earendil-works/pi-roam/v1/web/kit";
import { firstOffered, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type FormEvent, useState } from "react";
import styles from "./bots.module.css";
import { useBots } from "./bots-data.ts";
import { Bots, NewBotRoute } from "./contract.ts";
import { messages } from "./messages.ts";
import { botsPlugin } from "./plugin.ts";

const MAKES_SESSION = { makes: SessionWorkspace } as const;
const NONE = [] as const;

export function NewBot({ close }: ModalRouteProps) {
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const hold = useHeld(Bots, {}, NONE);
	const places = useRolePlaces(PI_WORKSPACE, MAKES_SESSION);
	// The person's own space rather than the whole Pi: the highest place below it.
	const rows = places.kind === "ready" ? [...places.rows].sort((a, b) => a.path.length - b.path.length) : [];
	const row = rows.find(({ path }) => path.length > 1) ?? rows.at(0);
	return (
		<Modal.Root open onOpenChange={(open: boolean) => !open && close()}>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup className={styles.modal} ref={scope.ref}>
						<CommandScopeProvider scope={scope}>
							<Stack gap="medium" align="stretch">
								<Modal.Title>{t("newBot")}</Modal.Title>
								<Text className={styles.quiet}>{t("newBotWhy")}</Text>
								{hold.kind === "unavailable" && <Text>{t("ownersOnly")}</Text>}
								{hold.kind === "failed" && <ErrorLine text={hold.error} />}
								{places.kind === "ready" && row === undefined && <Text>{t("nowhere")}</Text>}
								{hold.kind === "ready" && row !== undefined && (
									<BotForm held={hold.held} place={row.workspace} onCancel={close} />
								)}
							</Stack>
						</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

type BotFormProps = {
	readonly held: Held<typeof Bots>;
	readonly place: WorkspaceId;
	readonly onCancel: () => void;
};

function BotForm({ held, place, onCancel }: BotFormProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction(held);
	const defaults = useNearestDefaults(place);
	const offered = useSessionModels(place, "new");
	const [name, setName] = useState("");
	const ready = name.trim() !== "" && defaults.kind !== "loading" && offered.kind !== "loading";
	const make = async (event: FormEvent) => {
		event.preventDefault();
		if (!ready) return;
		// As Pi's own new session: the place's default model, else the first one offered.
		const chosen = defaults.kind === "ready" ? defaults.defaults?.model : undefined;
		const model = chosen ?? firstOffered(offered.kind === "ready" ? offered.rows : undefined);
		const made = await action.run((ctx) => held.plain.make({ name, place, model }, ctx));
		if (made.kind === "done") links.open({ kind: "workspace", workspace: made.value.session });
	};
	return (
		<form onSubmit={make}>
			<Stack gap="medium" align="stretch">
				<label className={styles.label} htmlFor="bot-name">
					{t("name")}
					<Input id="bot-name" autoComplete="off" maxLength={40} value={name} onValueChange={setName} />
				</label>
				<ErrorLine text={action.error} />
				<Stack direction="row" gap="small">
					<Button hierarchy="primary" type="submit" pending={action.pending} disabled={!ready}>
						{t("make")}
					</Button>
					<Button hierarchy="tertiary" onClick={onCancel}>
						{t("cancel")}
					</Button>
				</Stack>
			</Stack>
		</form>
	);
}

const NewBotCommand: Command = { id: botsPlugin.id("new"), title: messages.message("newBot"), icon: AddIcon };

/** The command, for owners; and its row in the sidebar while there is no bot: one is mostly enough. */
function NewBotSection() {
	const { t } = useMessages(messages);
	const hold = useBots();
	const href = useModalRouteHref()(NewBotRoute, []);
	const bots = hold.kind === "ready" ? hold.held.data.bots : [];
	const names = useTargetNames({ workspaces: bots.map(({ session }) => session) });
	const open = () => navigate(href);
	useCommand(NewBotCommand, hold.kind === "ready" ? open : undefined);
	if (hold.kind !== "ready" || names.loading || names.workspaces.size > 0) return null;
	return (
		<Button className={styles.railButton} hierarchy="tertiary" iconStart={<AddIcon />} onClick={open}>
			{t("newBot")}
		</Button>
	);
}

/** Below Search (order 2). */
export const NEW_BOT_SECTION: CodingRailSection = {
	slot: "header",
	part: botsPlugin.id("new"),
	order: 3,
	component: NewBotSection,
};
