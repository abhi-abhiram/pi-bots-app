// Moving a bot from before into a project of its own: a button in its chat, and a dialog that first names what it loses.
import { Button, Modal, Stack, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	navigate,
	type RouteShape,
	useAction,
	useMessages,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import {
	CommandScopeProvider,
	type ModalRouteProps,
	useModalRouteHref,
	useOverlayCommandScope,
} from "@earendil-works/pi-roam/v1/web/kit";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import styles from "./bots.module.css";
import { type BotsHeld, useBotOf, useBots, useHome } from "./bots-data.ts";
import { BOT_ID, type Bot, type Losses, ToProjectRoute } from "./contract.ts";
import { messages } from "./messages.ts";

/** In the main chat of a bot that has no project. The dialog is a route: a phone's menu closes over its own items. */
export function ToProjectButton({ where: { session, conversation } }: ComposerButtonProps) {
	const bot = useBotOf(session)?.bot;
	const home = useHome(bot?.id);
	return bot === undefined || home !== null ? null : <InChat bot={bot} conversation={conversation} />;
}

function InChat({ bot, conversation }: { readonly bot: Bot; readonly conversation: string | undefined }) {
	const { t } = useMessages(messages);
	const href = useModalRouteHref();
	const main = useMainConversation(bot.session);
	if (main.kind !== "ready" || main.main !== conversation) return null;
	return (
		<Button hierarchy="tertiary" onClick={() => navigate(href(ToProjectRoute, [bot.id]))}>
			{t("toProject")}
		</Button>
	);
}

/** The bot's id. */
export const toProjectRoute: RouteShape<string> = {
	parse: ([bot, ...inner]) => (bot !== undefined && BOT_ID.test(bot) ? { value: bot, inner } : undefined),
	format: (bot) => [bot],
};

export function ToProject({ route, close }: ModalRouteProps<string>) {
	const hold = useBots();
	if (hold.kind !== "ready") return null;
	const bot = hold.held.data.bots.find(({ id }) => id === route.value);
	return bot === undefined ? null : <MoveDialog held={hold.held} session={bot.session} close={close} />;
}

type MoveProps = { readonly held: BotsHeld; readonly session: SessionId; readonly close: () => void };

function MoveDialog({ held, session, close }: MoveProps) {
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const action = useAction(held);
	const { overlap } = action;
	const names = useTargetNames({ workspaces: [session] });
	const [losses, setLosses] = useState<Losses>();
	useEffect(() => {
		let current = true;
		void overlap(async (ctx) => {
			const found = await held.plain.losses({ session }, ctx);
			if (current) setLosses(found);
		});
		return () => {
			current = false;
		};
	}, [held, overlap, session]);
	const loses = losses !== undefined && losses.names.length + losses.unseen + losses.uses > 0;
	const move = async () => {
		const done = await action.run((ctx) => held.plain.toProject({ session, accepts: losses ?? null }, ctx));
		if (done.kind !== "done") return;
		// It came to lose something since this was opened: named before it moves.
		if (done.value.kind === "loses") setLosses(done.value);
		else close();
	};
	return (
		<Modal.Root open onOpenChange={(open: boolean) => !open && close()}>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup className={styles.modal} ref={scope.ref}>
						<CommandScopeProvider scope={scope}>
							<Stack gap="medium" align="stretch">
								<Modal.Title>{t("toProject")}</Modal.Title>
								<Text className={styles.quiet}>
									{t("toProjectWhy", names.workspaces.get(session)?.name ?? t("theBot"))}
								</Text>
								{losses !== undefined && !loses && <Text>{t("losesNothing")}</Text>}
								{losses !== undefined && loses && (
									<div>
										<Text>{t("loses")}</Text>
										<ul className={styles.losses}>
											{losses.names.map((name) => (
												<li key={name}>{name}</li>
											))}
											{losses.unseen > 0 && <li>{t("losesUnseen", losses.unseen)}</li>}
											{losses.uses > 0 && <li>{t("losesUses", losses.uses)}</li>}
										</ul>
									</div>
								)}
								<ErrorLine text={action.error} />
								<Stack direction="row" gap="small">
									<Button
										hierarchy="primary"
										pending={action.pending}
										disabled={losses === undefined}
										onClick={move}
									>
										{t(loses ? "moveAnyway" : "move")}
									</Button>
									<Button hierarchy="tertiary" onClick={close}>
										{t("cancel")}
									</Button>
								</Stack>
							</Stack>
						</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
