// A bot's memory: what it starts every chat with, its notes, and its latest saves, each to change or take back.
import { Button, Heading, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import styles from "./bots.module.css";
import type { BotsHeld } from "./bots-app.tsx";
import { type Bot, INDEX, type Memory, type Note } from "./contract.ts";
import { messages } from "./messages.ts";

type Props = { readonly bot: Bot; readonly held: BotsHeld; readonly onChat: () => void };

export function MemoryPage({ bot, held, onChat }: Props) {
	const { t, locale } = useMessages(messages);
	const { run, pending, error } = useAction(held);
	const [memory, setMemory] = useState<Memory>();
	const load = useCallback(
		() => run(async (ctx) => setMemory(await held.plain.memory({ bot: bot.id }, ctx))),
		[run, held.plain, bot.id],
	);
	useEffect(() => void load(), [load]);
	if (memory === undefined) return <ErrorLine text={error} />;
	const change = (call: (ref: BotsHeld["plain"], ctx: Parameters<Parameters<typeof run>[0]>[0]) => Promise<unknown>) =>
		run(async (ctx) => {
			await call(held.plain, ctx);
			setMemory(await held.plain.memory({ bot: bot.id }, ctx));
		});
	const write = (note: string, was: string) => async (text: string) =>
		(await change((ref, ctx) => ref.write({ bot: bot.id, note, was, text }, ctx))).kind === "done";
	const lines = (notes: readonly Note[]) =>
		notes.map((note) => (
			<NoteLine
				key={note.name}
				note={note}
				pending={pending}
				onWrite={write(note.name, note.text)}
				onForget={() => change((ref, ctx) => ref.forget({ bot: bot.id, note: note.name }, ctx))}
			/>
		));
	const notes = memory.notes.filter(({ archived }) => !archived);
	const archived = memory.notes.filter((note) => note.archived);
	return (
		<Stack gap="large" align="stretch" className={styles.page}>
			<div className={styles.row}>
				<Stack gap="xxSmall">
					<Heading level={1} size={2}>
						{t("memoryOf", bot.name)}
					</Heading>
					{bot.about !== "" && <Text className={`${styles.quiet} ${styles.about}`}>{bot.about}</Text>}
				</Stack>
				<Button hierarchy="primary" onClick={onChat}>
					{t("newChat")}
				</Button>
			</div>
			<ErrorLine text={error} />
			<Part title={t("always")} why={t("alwaysWhy")}>
				<Editable
					name={INDEX}
					text={memory.index}
					shown={profileOf(memory.index) || t("onlyNotes")}
					pending={pending}
					onWrite={write(INDEX, memory.index)}
				/>
			</Part>
			<Part title={t("notes")} why={notes.length === 0 ? t("noNotes") : t("notesWhy")}>
				{lines(notes)}
			</Part>
			{archived.length > 0 && <Part title={t("archive")}>{lines(archived)}</Part>}
			<Part title={t("saves")} why={memory.saves.length === 0 ? t("noSaves") : undefined}>
				{memory.saves.map(({ commit, at, what }) => (
					<div key={commit} className={`${styles.row} ${styles.note}`}>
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
		</Stack>
	);
}

/** The index without its title and the notes' lines, which the page lists below, in plain text. */
export const profileOf = (index: string): string =>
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
	readonly onWrite: (text: string) => Promise<boolean>;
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

type EditableProps = {
	readonly name: string;
	readonly text: string;
	/** What to read instead of `text`. */
	readonly shown?: string;
	readonly pending: boolean;
	readonly onWrite: (text: string) => Promise<boolean>;
	readonly children?: ReactNode;
};

/** A text to read, and to edit in place; `onWrite` answers whether it was saved, and the draft stays until it is. */
function Editable({ name, text, shown = text, pending, onWrite, children }: EditableProps) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState<string>();
	const save = async (next: string) => {
		if (await onWrite(next)) setDraft(undefined);
	};
	if (draft === undefined)
		return (
			<Stack gap="small" align="stretch">
				<p className={styles.text}>{shown.trim()}</p>
				<Stack direction="row" gap="small">
					<Button hierarchy="secondary" aria-label={t("editNote", name)} onClick={() => setDraft(text)}>
						{t("edit")}
					</Button>
					{children}
				</Stack>
			</Stack>
		);
	return (
		<Stack gap="small" align="stretch">
			<TextArea className={styles.field} aria-label={t("editNote", name)} value={draft} onValueChange={setDraft} />
			<Stack direction="row" gap="small">
				<Button hierarchy="primary" pending={pending} onClick={() => save(draft)}>
					{t("save")}
				</Button>
				<Button hierarchy="tertiary" onClick={() => setDraft(undefined)}>
					{t("cancel")}
				</Button>
			</Stack>
		</Stack>
	);
}
