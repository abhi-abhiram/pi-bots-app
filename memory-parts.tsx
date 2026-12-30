// A bot's memory beside its chat: what it always knows, its notes, and its latest saves, each to change or take
// back.
import { Button, Heading, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	type SidePartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import styles from "./bots.module.css";
import { type BotsHeld, useBotOf } from "./bots-data.ts";
import { type Bot, INDEX, type Memory, type Note } from "./contract.ts";
import { CopiesSetting } from "./copies-parts.tsx";
import { FreshStartSetting } from "./fresh-parts.tsx";
import { messages } from "./messages.ts";
import { MemoryPane } from "./panes.ts";

export function MemoryButton({ where: { session } }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	if (useBotOf(session) === undefined || side === undefined) return null;
	return (
		<Button hierarchy="tertiary" onClick={() => side.open(MemoryPane)}>
			{t("memory")}
		</Button>
	);
}

export function MemoryView({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const own = useBotOf(session);
	return (
		<div className={styles.pane}>
			{own === undefined ? (
				<Text>{t("ownersOnly")}</Text>
			) : (
				<>
					<FreshStartSetting session={session} />
					<MemoryParts key={own.bot.id} {...own} />
					<Part title={t("atOnce")} why={t("atOnceWhy")}>
						<CopiesSetting />
					</Part>
				</>
			)}
		</div>
	);
}

function MemoryParts({ bot, held }: { readonly bot: Bot; readonly held: BotsHeld }) {
	const { t, locale } = useMessages(messages);
	const { run, pending, error } = useAction(held);
	const [memory, setMemory] = useState<Memory>();
	const load = useCallback(
		() => run(async (ctx) => setMemory(await held.plain.memory({ bot: bot.id }, ctx))),
		[run, held.plain, bot.id],
	);
	useEffect(() => void load(), [load]);
	if (memory === undefined) return <ErrorLine text={error} />;
	const change = (call: (ref: BotsHeld["plain"], ctx: Context) => Promise<unknown>) =>
		run(async (ctx) => {
			await call(held.plain, ctx);
			setMemory(await held.plain.memory({ bot: bot.id }, ctx));
		});
	const write = (note: string) => async (was: string, text: string) =>
		(await change((ref, ctx) => ref.write({ bot: bot.id, note, was, text }, ctx))).kind === "done";
	const lines = (notes: readonly Note[]) =>
		notes.map((note) => (
			<NoteLine
				key={note.name}
				note={note}
				pending={pending}
				onWrite={write(note.name)}
				onForget={() => change((ref, ctx) => ref.forget({ bot: bot.id, note: note.name }, ctx))}
			/>
		));
	const notes = memory.notes.filter(({ archived }) => !archived);
	const archived = memory.notes.filter((note) => note.archived);
	return (
		<>
			<ErrorLine text={error} />
			<Part title={t("always")} why={t("alwaysWhy")}>
				<Editable
					name={INDEX}
					text={memory.index}
					shown={profileOf(memory.index) || t("onlyNotes")}
					pending={pending}
					onWrite={write(INDEX)}
				/>
			</Part>
			<Part title={t("notes")} why={notes.length === 0 ? t("noNotes") : t("notesWhy")}>
				{lines(notes)}
			</Part>
			{archived.length > 0 && <Part title={t("archive")}>{lines(archived)}</Part>}
			<Part title={t("saves")} why={memory.saves.length === 0 ? t("noSaves") : undefined}>
				{memory.saves.map(({ commit, at, what }) => (
					<div key={commit} className={styles.row}>
						<div>
							<Text>{what}</Text>
							<Text className={styles.quiet} render={<div />}>
								{new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}
							</Text>
						</div>
						<Button
							hierarchy="tertiary"
							aria-label={t("undoSave", what)}
							disabled={pending}
							onClick={() => change((ref, ctx) => ref.undo({ bot: bot.id, commit }, ctx))}
						>
							{t("undo")}
						</Button>
					</div>
				))}
			</Part>
		</>
	);
}

/** The index without its title and the notes' lines, which the page lists below, in plain text. */
const profileOf = (index: string): string =>
	index
		.replace(/^# .*$/m, "")
		.replace(/^## Index$/m, "")
		.replace(/^- \[[^\]]*\]\([^)]+\).*$/gm, "")
		.replace(/^#+ /gm, "")
		.replace(/^- /gm, "• ")
		.replace(/\n{3,}/g, "\n\n")
		.trim();

type PartProps = { readonly title: string; readonly why?: string | undefined; readonly children?: ReactNode };

function Part({ title, why, children }: PartProps) {
	return (
		<Stack gap="small" align="stretch">
			<Heading level={2} size={4}>
				{title}
			</Heading>
			{why !== undefined && <Text className={styles.quiet}>{why}</Text>}
			{children}
		</Stack>
	);
}

type NoteLineProps = {
	readonly note: Note;
	readonly pending: boolean;
	readonly onWrite: OnWrite;
	readonly onForget: () => void;
};

function NoteLine({ note: { name, about, text }, pending, onWrite, onForget }: NoteLineProps) {
	const { t } = useMessages(messages);
	const title = name.replace(/^archive\//, "").replace(/\.md$/, "");
	return (
		<details className={styles.note}>
			<summary>
				{title}
				{about !== "" && <span className={styles.quiet}>{` · ${about}`}</span>}
			</summary>
			<Editable name={title} text={text} pending={pending} onWrite={onWrite}>
				<Button
					hierarchy="tertiary"
					semantic="negative"
					aria-label={t("forgetNote", title)}
					disabled={pending}
					onClick={onForget}
				>
					{t("forget")}
				</Button>
			</Editable>
		</details>
	);
}

/** Saves `text` over `was`, the text the edit began from; answers whether it was saved. */
type OnWrite = (was: string, text: string) => Promise<boolean>;

type EditableProps = {
	readonly name: string;
	readonly text: string;
	/** What to read instead of `text`. */
	readonly shown?: string;
	readonly pending: boolean;
	readonly onWrite: OnWrite;
	readonly children?: ReactNode;
};

/**
 * A text to read, and to edit in place; the draft stays until it is saved. It keeps the text it began from: `text` may
 * have been read again since, and saving over that would lose what the bot wrote meanwhile.
 */
function Editable({ name, text, shown = text, pending, onWrite, children }: EditableProps) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<{ readonly was: string; readonly text: string }>();
	const save = async (was: string, next: string) => {
		if (await onWrite(was, next)) setDraft(undefined);
	};
	if (draft === undefined)
		return (
			<Stack gap="small" align="stretch">
				<p className={styles.text}>{shown.trim()}</p>
				<Stack direction="row" gap="small">
					<Button
						hierarchy="secondary"
						aria-label={t("editNote", name)}
						onClick={() => setDraft({ was: text, text })}
					>
						{t("edit")}
					</Button>
					{children}
				</Stack>
			</Stack>
		);
	return (
		<Stack gap="small" align="stretch">
			<TextArea
				className={styles.field}
				aria-label={t("editNote", name)}
				value={draft.text}
				onValueChange={(next: string) => setDraft({ was: draft.was, text: next })}
				onKeyDown={(event) => {
					// Escape would close the panel and lose what was typed.
					if (event.key === "Escape") event.stopPropagation();
				}}
			/>
			<Stack direction="row" gap="small">
				<Button hierarchy="primary" pending={pending} onClick={() => save(draft.was, draft.text)}>
					{t("save")}
				</Button>
				<Button hierarchy="tertiary" onClick={() => setDraft(undefined)}>
					{t("cancel")}
				</Button>
			</Stack>
		</Stack>
	);
}
