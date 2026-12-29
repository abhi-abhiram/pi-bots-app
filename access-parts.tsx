// The access a thread has outside its bot's project, on the page: named in the thread's composer, and taken back in a
// dialog. A thread that waits because it has more than its bot says so there.
import { Button, Modal, Stack, Text } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, navigate, type RouteShape, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	CommandScopeProvider,
	type ModalRouteProps,
	useModalRouteHref,
	useOverlayCommandScope,
} from "@earendil-works/pi-roam/v1/web/kit";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import type { Missing } from "./access.ts";
import styles from "./bots.module.css";
import { messages } from "./messages.ts";
import { AccessRoute, type BotThread } from "./sessions-contract.ts";
import { useThreadsHeld } from "./sessions-data.ts";

const threadIn = (rows: readonly BotThread[] | undefined, session: SessionId | undefined) =>
	rows?.find((row) => session !== undefined && row.session === session);

/** In a thread that is a session: where it has access. */
export function AccessButton({ where: { session } }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const href = useModalRouteHref();
	const thread = threadIn(useThreadsHeld()?.data.threads, session);
	const access = useAccess(thread?.session ?? undefined);
	if (thread === undefined || session === undefined) return null;
	const names = access.rows?.map(({ name }) => name).join(", ");
	return (
		<Button className={styles.access} hierarchy="tertiary" onClick={() => navigate(href(AccessRoute, [session]))}>
			{names ? t("accessTo", names) : t("access")}
		</Button>
	);
}

/** Beside Send in a thread that waits: nothing else would say why it doesn't go on. */
export function HeldNote({ where: { session } }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const href = useModalRouteHref();
	const thread = threadIn(useThreadsHeld()?.data.threads, session);
	if (!thread?.held || session === undefined) return null;
	return (
		<Button hierarchy="secondary" onClick={() => navigate(href(AccessRoute, [session]))}>
			{t("heldButton")}
		</Button>
	);
}

/** The thread's roles outside its bot's project, read again when the plugin changed them and by `again`. */
function useAccess(session: SessionId | undefined) {
	const held = useThreadsHeld();
	const thread = threadIn(held?.data.threads, session);
	const action = useAction(held);
	const { overlap } = action;
	const [rows, setRows] = useState<readonly Missing[]>();
	const ready = thread?.done === true;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `changes`: read again after each.
	useEffect(() => {
		if (held === undefined || session === undefined || !ready) return;
		let current = true;
		void overlap(async (ctx) => {
			const found = await held.plain.access({ session }, ctx);
			if (current) setRows(found);
		});
		return () => {
			current = false;
		};
	}, [held, overlap, session, ready, thread?.changes]);
	return { held, thread, rows, error: action.error };
}

/** The thread's session: compared with the threads there are, so what is typed there is no id yet. */
export const accessRoute: RouteShape<string> = {
	parse: ([session, ...inner]) => (session === undefined ? undefined : { value: session, inner }),
	format: (session) => [session],
};

export function AccessDialog({ route, close }: ModalRouteProps<string>) {
	const session = useThreadsHeld()?.data.threads.find((each) => each.session === route.value)?.session;
	return session ? <Access session={session} close={close} /> : null;
}

const WHY = { more: "heldWhy", chat: "heldNoChat", unread: "heldUnread" } as const;

function Access({ session, close }: { readonly session: SessionId; readonly close: () => void }) {
	const { t } = useMessages(messages);
	const scope = useOverlayCommandScope();
	const { held, thread, rows, error } = useAccess(session);
	const action = useAction(held);
	if (thread === undefined) return null;
	const take = (workspace: WorkspaceId | null) =>
		action.run(async (ctx) => held?.plain.takeBack({ session, workspace }, ctx));
	const lower = () => action.run(async (ctx) => held?.plain.lower({ session }, ctx));
	return (
		<Modal.Root open onOpenChange={(open: boolean) => !open && close()}>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup className={styles.modal} ref={scope.ref}>
						<CommandScopeProvider scope={scope}>
							<Stack gap="medium" align="stretch">
								<Modal.Title>{t("access")}</Modal.Title>
								<Text className={styles.quiet}>{t("accessWhy")}</Text>
								{thread.held && (
									<div className={styles.held}>
										<Text>{t(WHY[thread.held])}</Text>
										{thread.held === "more" && (
											<Button hierarchy="primary" pending={action.pending} onClick={lower}>
												{t("lower")}
											</Button>
										)}
									</div>
								)}
								{rows?.length === 0 && <Text>{t("noAccess")}</Text>}
								<div>
									{rows?.map(({ workspace, name, role }) => (
										<div key={workspace} className={styles.row}>
											<span>
												{name} <span className={styles.quiet}>{t(role)}</span>
											</span>
											<Button
												hierarchy="tertiary"
												aria-label={t("takeBackAt", name)}
												disabled={action.pending}
												onClick={() => take(workspace)}
											>
												{t("takeBack")}
											</Button>
										</div>
									))}
								</div>
								{thread.missing.length > 0 && (
									<div>
										<Text>{t("missing")}</Text>
										<ul className={styles.losses}>
											{thread.missing.map(({ workspace, name, role }) => (
												<li key={`${workspace} ${name}`}>
													{name} <span className={styles.quiet}>{t(role)}</span>
												</li>
											))}
										</ul>
									</div>
								)}
								<ErrorLine text={action.error ?? error} />
								<Stack direction="row" gap="small">
									{rows !== undefined && rows.length > 1 && (
										<Button hierarchy="secondary" pending={action.pending} onClick={() => take(null)}>
											{t("takeAllBack")}
										</Button>
									)}
									<Button hierarchy="tertiary" onClick={close}>
										{t("close")}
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
