// A bot's copies on the page: asking a bot from any chat's composer, the copy beside that chat, the list of those started
// there, and their results.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, ButtonLink, Composer, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { SessionPresence } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Command,
	ErrorLine,
	NotAvailable,
	Popover,
	type RouteShape,
	SmartToyIcon,
	useAction,
	useHeld,
	useKeyMatch,
	useLinks,
	useMessages,
	usePopup,
	useTargetNames,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import type { MentionTypePage, SourceProps } from "@earendil-works/pi-roam/v1/web/mentions";
import { MainConversationOf, type MainConversationTold, NOT_TOLD } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComposerButtonProps,
	type EntryRendererProps,
	OpenConversationProvider,
	SessionComposer,
	SessionSideProvider,
	type SidePartProps,
	type SideTabNameProps,
	Transcript,
	TranscriptDock,
	useMarkRead,
	useSessionSide,
	WorkingMark,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "./bots.module.css";
import { useBots } from "./bots-data.ts";
import { askedOf, type Named, type Written } from "./copies-ask.ts";
import { AT_ONCE_MAX, Copies, type Copy, type CopyState } from "./copies-contract.ts";
import { messages } from "./messages.ts";
import { CopyPane } from "./panes.ts";
import { Saved } from "./saved.tsx";
import { emptied, type Piece, wordsOf } from "./thread-parts.tsx";

const COPIES = ["copies"] as const;
const NO_READ = [] as const;

/** The copies, live; none known while they load and for a reader who isn't an owner. */
function useCopies(): readonly Copy[] | undefined {
	const hold = useHeld(Copies, {}, COPIES);
	return hold.kind === "ready" ? hold.held.data.copies : undefined;
}

/** The bots by name; those whose chat was archived have none. */
function useNamedBots(): readonly Named[] {
	const hold = useBots();
	const bots = hold.kind === "ready" ? hold.held.data.bots : undefined;
	const { workspaces } = useTargetNames({ workspaces: bots?.map(({ session }) => session) ?? [] });
	return useMemo(
		() =>
			bots?.flatMap(({ id, session }) => {
				const name = workspaces.get(session)?.name;
				return name === undefined ? [] : [{ id, session, name }];
			}) ?? [],
		[bots, workspaces],
	);
}

/** Closes the view of a copy as it gets done, in the session area around the caller; one opened later stays. */
function useClosing(copies: readonly Copy[] | undefined): void {
	const tabs = useSessionTabs();
	const under = useRef<ReadonlySet<string>>(new Set());
	useEffect(() => {
		if (tabs === undefined || copies === undefined) return;
		const ended = copies.filter(({ id, state }) => state === "done" && under.current.has(id));
		under.current = new Set(copies.flatMap(({ id, state }) => (state === "done" ? [] : [id])));
		// The area names a view by its part and its piece; were that changed, the view would stay and show the result.
		const panes = tabs.views.filter(({ pane }) =>
			ended.some(({ id }) => pane === `side:${CopyPane.part}/${encodeURIComponent(id)}`),
		);
		if (panes.length > 0) tabs.close(panes.map(({ pane }) => pane));
	}, [tabs, copies]);
}

// The composer's own keys, which the person may have changed: Pi Roam exports no name for them.
const SEND: Command = { id: "pi.transcript.send", title: messages.message("copy"), keys: ["enter"] };
const QUEUE: Command = { id: "pi.transcript.queue", title: messages.message("copy"), keys: ["alt+enter"] };
/** Pi Roam's own test: Enter adds a line there. */
const TOUCH = "(pointer: coarse) and (not (any-pointer: fine))";

/** In every session's composer: takes a message that begins with a bot, and says beforehand that it will. */
export function AskBot({ where: { session, conversation } }: ComposerButtonProps) {
	const copies = useCopies();
	const bots = useNamedBots();
	useClosing(copies);
	const asked = Composer.useValue((value) => askedOf(value as Written, bots)?.bot.id);
	const bot = bots.find(({ id }) => id === asked);
	if (bot === undefined || session === undefined || conversation === undefined) return null;
	return <Ask bot={bot} bots={bots} chat={session} conversation={conversation} />;
}

type AskProps = {
	readonly bot: Named;
	readonly bots: readonly Named[];
	readonly chat: SessionId;
	readonly conversation: ConversationKey;
};

function Ask({ bot, bots, chat, conversation }: AskProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(Copies, {}, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const side = useSessionSide();
	const actions = Composer.useActions();
	const mark = useRef<HTMLOutputElement>(null);
	const [plain, setPlain] = useState(true);
	/** What was refused: tried again as it stands, it is the same start. */
	const refused = useRef<{ readonly text: string; readonly id: string }>(undefined);
	const isSend = useKeyMatch(SEND);
	const isQueue = useKeyMatch(QUEUE);
	const start = async () => {
		const value = actions.getValue();
		const asked = askedOf(value as Written, bots);
		if (held === undefined || asked === undefined || action.pending) return;
		const task = wordsOf(asked.rest as readonly Piece[]);
		setPlain(task !== undefined);
		if (!task) return;
		const text = `${asked.bot.id} ${task}`;
		const id = refused.current?.text === text ? refused.current.id : uuidv7();
		refused.current = { text, id };
		const result = await action.run((ctx) =>
			held.plain.start({ id, bot: asked.bot.id, task, chat, conversation }, ctx),
		);
		if (result.kind !== "done") return;
		refused.current = undefined;
		// Typed on meanwhile: the words stay.
		if (actions.getValue() === value) emptied(actions, value);
		side?.open(CopyPane, id);
	};
	const latest = useRef(start);
	useEffect(() => {
		latest.current = start;
	});
	// Pi Roam lets no plugin take a message before it is sent, so the press that sends is taken on its way there: before
	// React sees it. Were the composer's marks gone, the message would go to this chat, which reads that a bot is named.
	useEffect(() => {
		const composer = mark.current?.closest("[data-composer]");
		if (!composer) return;
		const take = (event: Event) => {
			event.preventDefault();
			event.stopPropagation();
			void latest.current();
		};
		const onKey = (event: Event) => {
			const key = event as KeyboardEvent;
			const field = (key.target as Element).closest("[data-message]");
			if (field === null || key.isComposing || field.hasAttribute("data-popup-open")) return;
			if (isQueue(key) || (isSend(key) && !matchMedia(TOUCH).matches)) take(key);
		};
		const onClick = (event: Event) => {
			if ((event.target as Element).closest("[data-composer-send]") !== null) take(event);
		};
		composer.addEventListener("keydown", onKey, true);
		composer.addEventListener("click", onClick, true);
		return () => {
			composer.removeEventListener("keydown", onKey, true);
			composer.removeEventListener("click", onClick, true);
		};
	}, [isSend, isQueue]);
	return (
		<>
			<ErrorLine text={plain ? action.error : t("copyPlain")} />
			<output ref={mark} className={styles.asks}>
				{t("startsCopy", bot.name)}
			</output>
		</>
	);
}

/** The bots in the `@` list of a session's composer. */
function BotSource({ query, where, base, purpose, report }: SourceProps<{ bot: string }>) {
	const bots = useNamedBots();
	const here = base && purpose === "insert" && where.session !== undefined;
	useEffect(() => {
		const items = here
			? bots
					.map(({ id, name }) => ({ key: id, subject: { bot: id }, label: name, score: rankLabel(query, name) }))
					.filter(({ score }) => score > 0)
			: [];
		report({ query, items, done: true });
	}, [query, bots, here, report]);
	return null;
}

export const BOT_MENTION: MentionTypePage<{ bot: string }> = {
	title: messages.message("bots"),
	icon: SmartToyIcon,
	source: BotSource,
	describe: () => messages.message("aBot"),
};

const WORDS = {
	waiting: "copyWaiting",
	starting: "working",
	working: "working",
	asks: "copyAsks",
	failed: "failed",
	stopped: "stopped",
	done: "done",
	closed: "copyClosed",
} as const satisfies Record<CopyState, string>;

function StateOf({ state }: { readonly state: CopyState }) {
	const { t } = useMessages(messages);
	const working = state === "starting" || state === "working";
	return (
		<span className={state === "asks" || state === "failed" ? styles.fresh : styles.quiet} data-copy-state={state}>
			{working ? (
				<span role="img" aria-label={t("working")} className={styles.working}>
					<WorkingMark working />
				</span>
			) : (
				t(WORDS[state])
			)}
		</span>
	);
}

/** The states in which nothing goes on without the person. */
const NEEDS: readonly CopyState[] = ["asks", "failed", "stopped"];
const WORKS: readonly CopyState[] = ["starting", "working"];
/** The list's order: what asks for the person first. */
const RANKS: readonly (readonly CopyState[])[] = [NEEDS, WORKS, ["waiting"], ["done"]];

/** Below a chat's message box, once a session was started there: how they stand, and the list of them. */
export function SessionsButton({ where: { session, conversation } }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const side = useSessionSide();
	const copies = useCopies();
	// One that a person archived is in the Archive.
	const here = copies?.filter(
		(copy) => copy.chat === session && copy.conversation === conversation && copy.state !== "closed",
	);
	const toView = useRef(false);
	const list = useRef<HTMLDivElement>(null);
	if (here === undefined || here.length === 0) return null;
	const count = (states: readonly CopyState[]) => here.filter(({ state }) => states.includes(state)).length;
	const [needs, works, waits] = [count(NEEDS), count(WORKS), count(["waiting"])];
	const words = needs > 0 ? t("needYou", needs) : works > 0 ? t("atWork", works) : waits > 0 ? t("inLine", waits) : "";
	const rows = RANKS.flatMap((states) => here.filter(({ state }) => states.includes(state)).reverse());
	const open = (id: string) => {
		toView.current = true;
		popup.onOpenChange(false);
		side?.open(CopyPane, id);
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
							{rows.map(({ id, name, title, state }) => (
								<button
									key={id}
									type="button"
									className={styles.sessionRow}
									aria-label={t("openCopy", name, title, t(WORDS[state]))}
									disabled={side === undefined}
									onClick={() => open(id)}
								>
									<span className={styles.sessionWords}>
										<span className={styles.title}>{title}</span>
										<span className={styles.quiet}>{name}</span>
									</span>
									<StateOf state={state} />
								</button>
							))}
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

export function CopyResult({ entry }: EntryRendererProps<{ name: string; title: string; result: string }>) {
	const { t } = useMessages(messages);
	const { name, title, result } = entry.data;
	return (
		<section className={styles.result} aria-label={t("copyResult", name, title)} data-copy-result="">
			<Text className={styles.quiet}>{t("copyResult", name, title)}</Text>
			<Markdown text={result} />
		</section>
	);
}

export function CopyNoteLine({ entry }: EntryRendererProps<{ note: string }>) {
	const { t } = useMessages(messages);
	return <Text className={styles.quiet}>{t("copyNote", entry.data.note)}</Text>;
}

/** The view's piece of the address: the copy's id. */
export const copyRoute: RouteShape<string> = {
	parse: ([id, ...inner]) => (id === undefined || id.length > 100 ? undefined : { value: id, inner }),
	format: (id) => [id],
};

/** The tab's name: what the copy does. */
export function CopyTabName({ value, onName }: SideTabNameProps<string>) {
	const title = useCopies()?.find(({ id }) => id === value)?.title;
	useEffect(() => onName(title), [title, onName]);
	return null;
}

/** A copy beside the chat it was asked in, to read and to answer. */
export function CopyView({ route }: SidePartProps<string>) {
	const { t } = useMessages(messages);
	const copies = useCopies();
	useClosing(copies);
	if (copies === undefined) return null;
	const copy = copies.find(({ id }) => id === route.value);
	if (copy === undefined || copy.state === "closed") return <NotAvailable />;
	if (copy.state === "done") return <Done key={copy.id} copy={copy} />;
	if (copy.session === null)
		return (
			<div className={styles.pane}>
				<StateOf state={copy.state} />
				{copy.state === "waiting" && <Text className={styles.quiet}>{t("copyWaitingWhy")}</Text>}
			</div>
		);
	return <Beside key={copy.session} copy={copy} session={copy.session} />;
}

/** A done copy: its session is archived, so what it handed in is shown in its place. */
function Done({ copy: { id, name, title } }: { readonly copy: Copy }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Copies, {}, NO_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap, error } = useAction(held);
	const [result, setResult] = useState<string>();
	useEffect(() => {
		if (held === undefined) return;
		let current = true;
		void overlap((ctx) => held.plain.result({ id }, ctx)).then((reply) => {
			if (current && reply.kind === "done") setResult(reply.value);
		});
		return () => {
			current = false;
		};
	}, [held, overlap, id]);
	return (
		<div className={styles.pane} data-copy-done={id}>
			<div className={styles.cardHead}>
				<Text className={styles.title}>{t("copyOf", name)}</Text>
				<StateOf state="done" />
			</div>
			<Text>{title}</Text>
			<ErrorLine text={error} />
			{result !== undefined && (
				<div className={styles.result}>
					<Markdown text={result === "" ? t("copyNoResult") : result} />
				</div>
			)}
			<Text className={styles.quiet}>{t("copyDoneWhy")}</Text>
		</div>
	);
}

function Beside({ copy, session }: { readonly copy: Copy; readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const [{ main, agent }, setTold] = useState<MainConversationTold>(NOT_TOLD);
	const { onShown, error } = useMarkRead(session);
	const href = useLinks().href({ kind: "workspace", workspace: session });
	// Showing it is being there: no phone is told of what is in front of its person.
	useHeld(SessionPresence, { session }, NO_READ);
	// What it opens would open in the chat's area, which knows nothing of the copy: there is no area here.
	return (
		<SessionSideProvider value={undefined}>
			<OpenConversationProvider value={undefined}>
				<MainConversationOf onTold={setTold} session={session} />
				<div className={styles.copy} data-copy-pane={copy.id}>
					<div className={styles.copyHead}>
						<Text className={styles.title}>{t("copyOf", copy.name)}</Text>
						<StateOf state={copy.state} />
						<ButtonLink hierarchy="tertiary" href={href}>
							{t("openFull")}
						</ButtonLink>
					</div>
					<ErrorLine text={agent?.kind === "failed" ? agent.error : error} />
					<Transcript conversation={main} onShown={onShown} session={session} />
					{main !== undefined && (
						<TranscriptDock>
							<SessionComposer conversation={main} key={main} session={session} />
						</TranscriptDock>
					)}
				</div>
			</OpenConversationProvider>
		</SessionSideProvider>
	);
}

const AT_ONCE = ["atOnce"] as const;

/** How many copies work at once, over all bots. */
export function CopiesSetting() {
	const { t } = useMessages(messages);
	const hold = useHeld(Copies, {}, AT_ONCE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const [bad, setBad] = useState(false);
	if (held === undefined) return <ErrorLine text={hold.kind === "failed" ? hold.error : undefined} />;
	const save = async (typed: string) => {
		const atOnce = Number(typed);
		const good = Number.isInteger(atOnce) && atOnce >= 1 && atOnce <= AT_ONCE_MAX;
		setBad(!good);
		return good && (await action.overlap((ctx) => held.plain.setAtOnce({ atOnce }, ctx))).kind === "done";
	};
	return (
		<>
			<Saved label={t("atOnce")} value={String(held.data.atOnce)} save={save} />
			<ErrorLine text={bad ? t("badAtOnce") : action.error} />
		</>
	);
}
