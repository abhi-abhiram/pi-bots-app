// The sessions of a chat: the bots' copies asked for in it, and the sessions its agent opened or gave work to. A button
// below its message box says how they stand, and lists them.
import { Button } from "@earendil-works/elanor-react";
import {
	checkValue,
	type RequestId,
	RequestInbox,
	type SelectionRow,
	SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	NotAvailable,
	Popover,
	type RouteShape,
	useAction,
	useHeld,
	useMessages,
	usePopup,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type SidePartProps,
	type SideTabNameProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Attached, AttachedTo, timeOf } from "./attached.ts";
import styles from "./bots.module.css";
import type { CopyState } from "./copies-contract.ts";
import { Beside, StateOf, useCopies } from "./copies-parts.tsx";
import { messages } from "./messages.ts";
import { AttachedPane, CopyPane } from "./panes.ts";

/** What the button counts, and the list's order. */
type Stand = "needs" | "works" | "waits" | "rests";
const ORDER: readonly Stand[] = ["needs", "works", "waits", "rests"];

const COPY_STANDS: Partial<Record<CopyState, Stand>> = {
	asks: "needs",
	failed: "needs",
	stopped: "needs",
	starting: "works",
	working: "works",
	waiting: "waits",
};

/** A copy's states, and that of a session nobody wrote to yet. */
type State = CopyState | "new";

type Row = {
	readonly key: string;
	readonly title: string;
	/** The bot, or the project. */
	readonly by: string;
	readonly state: State;
	readonly stand: Stand;
	readonly at: number;
	readonly open: () => void;
};

const ATTACHED = ["attached"] as const;
const FACTS = ["info", "activity"] as const;
const INFO = ["info"] as const;
const REVISION = ["revision"] as const;
const NONE: readonly Attached[] = [];

type Seen = { readonly name: string; readonly project: string; readonly state: State; readonly stand: Stand };

/** How a session an agent opened stands: `asked`, a request raised there waits for the reader. */
function standOf({ attention, summary }: Pick<SelectionRow, "attention" | "summary">, asked: boolean) {
	if (attention === "failed") return { state: "failed", stand: "needs" } as const;
	if (asked || attention === "needs-you") return { state: "asks", stand: "needs" } as const;
	if (attention === "working") return { state: "working", stand: "works" } as const;
	if (summary?.run === "stopped") return { state: "stopped", stand: "rests" } as const;
	const answered = typeof summary?.answeredAt === "number" && summary.answeredAt > 0;
	return { state: answered ? "done" : "new", stand: "rests" } as const;
}

/** Session `session` as the reader sees it now; none while it loads, once it is archived, and where they have no role. */
function useSeen(session: SessionId, asked: boolean): Seen | undefined {
	const hold = useWorkspace(session, FACTS);
	const info = hold.kind === "ready" && hold.held.data.info.present ? hold.held.data.info : undefined;
	const parent = useWorkspace(info?.parent ?? undefined, INFO);
	const activity = hold.kind === "ready" ? hold.held.data.activity : undefined;
	const place = parent.kind === "ready" && parent.held.data.info.present ? parent.held.data.info : undefined;
	// A session right in Pi is in no project.
	const project = place === undefined || place.parent === null ? "" : place.name;
	const name = info?.name;
	const { state, stand } =
		activity === undefined ? ({ state: "new", stand: "rests" } as const) : standOf(activity, asked);
	return useMemo(
		() => (name === undefined ? undefined : { name, project, state, stand }),
		[name, project, state, stand],
	);
}

/** The places where a request waits for the reader, read again as their Inbox changes. */
function useAsking(wanted: boolean): ReadonlySet<WorkspaceId> {
	const hold = useHeld(RequestInbox, wanted ? {} : undefined, REVISION);
	const inbox = hold.kind === "ready" ? hold.held : undefined;
	const revision = inbox?.data.revision;
	const { overlap } = useAction(inbox);
	const [asking, setAsking] = useState<ReadonlySet<WorkspaceId>>(new Set());
	useEffect(() => {
		if (inbox === undefined || revision === undefined) return;
		let current = true;
		void overlap(async (ctx) => {
			const found = new Set<WorkspaceId>();
			let after: RequestId | undefined;
			do {
				const page = await inbox.plain.actionablePage(
					{ limit: 50, ...(after === undefined ? {} : { after }) },
					ctx,
				);
				for (const { workspace } of page.rows) found.add(workspace);
				after = page.next;
			} while (after !== undefined);
			return found;
		}).then((reply) => {
			if (current && reply.kind === "done") setAsking(reply.value);
		});
		return () => {
			current = false;
		};
	}, [inbox, revision, overlap]);
	return asking;
}

type ProbeProps = {
	readonly session: SessionId;
	readonly asked: boolean;
	readonly onSeen: (session: SessionId, seen: Seen | undefined) => void;
};

/** Draws nothing: a session is held by a hook, and the list has any number of them. */
function Probe({ session, asked, onSeen }: ProbeProps) {
	const seen = useSeen(session, asked);
	useEffect(() => onSeen(session, seen), [session, seen, onSeen]);
	useEffect(() => () => onSeen(session, undefined), [session, onSeen]);
	return null;
}

export function SessionsButton({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<Sessions key={`${session} ${conversation}`} chat={session} conversation={conversation} />
	);
}

type SessionsProps = { readonly chat: SessionId; readonly conversation: ConversationKey };

function Sessions({ chat, conversation }: SessionsProps) {
	const copies = useCopies();
	const side = useSessionSide();
	const hold = useHeld(AttachedTo, { session: chat }, ATTACHED);
	const all = hold.kind === "ready" ? hold.held.data.attached : NONE;
	// A copy is listed as one, also when the chat's agent wrote to it.
	const attached = all.filter(
		(each) => each.conversation === conversation && !copies?.some((copy) => copy.session === each.session),
	);
	const asking = useAsking(attached.length > 0);
	const [seen, setSeen] = useState<ReadonlyMap<SessionId, Seen>>(new Map());
	const onSeen = useCallback((session: SessionId, now: Seen | undefined) => {
		setSeen((before) => {
			if (before.get(session) === now) return before;
			const after = new Map(before);
			if (now === undefined) after.delete(session);
			else after.set(session, now);
			return after;
		});
	}, []);
	const rows: Row[] = [
		// One that a person archived is in the Archive.
		...(copies ?? []).flatMap(({ id, name, title, state, ...copy }) =>
			copy.chat !== chat || copy.conversation !== conversation || state === "closed"
				? []
				: [
						{
							key: id,
							title,
							by: name,
							state,
							stand: COPY_STANDS[state] ?? "rests",
							at: timeOf(copy.session ?? id),
							open: () => side?.open(CopyPane, id),
						},
					],
		),
		...attached.flatMap(({ session, at }) => {
			const now = seen.get(session);
			return now === undefined
				? []
				: [
						{
							key: session,
							title: now.name,
							by: now.project,
							state: now.state,
							stand: now.stand,
							at,
							open: () => side?.open(AttachedPane, session),
						},
					];
		}),
	];
	rows.sort((a, b) => ORDER.indexOf(a.stand) - ORDER.indexOf(b.stand) || b.at - a.at);
	return (
		<>
			{attached.map(({ session }) => (
				<Probe key={session} session={session} asked={asking.has(session)} onSeen={onSeen} />
			))}
			{rows.length > 0 && <List rows={rows} opens={side !== undefined} />}
		</>
	);
}

function List({ rows, opens }: { readonly rows: readonly Row[]; readonly opens: boolean }) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const toView = useRef(false);
	const list = useRef<HTMLDivElement>(null);
	const count = (stand: Stand) => rows.filter((row) => row.stand === stand).length;
	const [needs, works, waits] = [count("needs"), count("works"), count("waits")];
	const words = needs > 0 ? t("needYou", needs) : works > 0 ? t("atWork", works) : waits > 0 ? t("inLine", waits) : "";
	const press = (open: () => void) => {
		toView.current = true;
		popup.onOpenChange(false);
		open();
	};
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={
					<Button hierarchy="tertiary" data-sessions-button={needs > 0 ? "needs" : works > 0 ? "works" : "rests"}>
						{t("sessions")}
						{words !== "" && <span className={needs > 0 ? styles.fresh : styles.quiet}>{`· ${words}`}</span>}
					</Button>
				}
			/>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={8}>
					<Popover.Popup
						className={styles.sessions}
						data-sessions-list=""
						// No row looks chosen before the person chose one.
						initialFocus={list}
						ref={list}
						// A session's view takes the focus; else the button has it back.
						finalFocus={() => {
							const viewed = toView.current;
							toView.current = false;
							return !viewed;
						}}
					>
						<Popover.Title className={styles.sessionsTitle}>{t("sessionsHere")}</Popover.Title>
						<div className={styles.sessionRows}>
							{rows.map(({ key, title, by, state, open }) => (
								<button
									key={key}
									type="button"
									className={styles.sessionRow}
									data-session-row={state}
									disabled={!opens}
									onClick={() => press(open)}
								>
									<span className={styles.sessionWords}>
										<span className={styles.title}>{title}</span>
										{by !== "" && <span className={styles.quiet}>{by}</span>}
									</span>
									<StateIn state={state} />
								</button>
							))}
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function StateIn({ state }: { readonly state: State }) {
	const { t } = useMessages(messages);
	return state === "new" ? <span className={styles.quiet}>{t("notStarted")}</span> : <StateOf state={state} />;
}

/** The view's piece of the address: the session. */
export const attachedRoute: RouteShape<SessionId> = {
	parse: ([session, ...inner]) =>
		session === undefined || checkValue(SessionId, session) !== undefined
			? undefined
			: { value: session as SessionId, inner },
	format: (session) => [session],
};

export function AttachedTabName({ value, onName }: SideTabNameProps<SessionId>) {
	const name = useSeen(value, false)?.name;
	useEffect(() => onName(name), [name, onName]);
	return null;
}

/** A session an agent opened or gave work to, beside the chat it did that from. */
export function AttachedView({ route: { value: session } }: SidePartProps<SessionId>) {
	const { t } = useMessages(messages);
	const hold = useWorkspace(session, INFO);
	const asking = useAsking(true);
	const seen = useSeen(session, asking.has(session));
	if (hold.kind === "unavailable") return <NotAvailable />;
	return (
		<Beside
			key={session}
			session={session}
			title={seen === undefined ? t("aSession") : [seen.name, seen.project].filter(Boolean).join(" · ")}
		>
			{seen !== undefined && <StateIn state={seen.state} />}
		</Beside>
	);
}
