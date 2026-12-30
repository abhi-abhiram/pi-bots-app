// The fresh start on the page: its marks in the chat, and its setting beside the bot's memory.
import { Input, Marker, Stack, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	RestartAltIcon,
	RowList,
	SwitchRow,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import styles from "./bots.module.css";
import { FreshStarts, type SaveData } from "./fresh-contract.ts";
import { messages } from "./messages.ts";

export function DayMark({ entry }: EntryRendererProps<{ day: string }>) {
	const { t, locale } = useMessages(messages);
	const day = new Date(`${entry.data.day}T00:00:00Z`).toLocaleDateString(locale, {
		weekday: "long",
		day: "numeric",
		month: "long",
		timeZone: "UTC",
	});
	return (
		<Marker.Root>
			<Marker.Label>
				<RestartAltIcon />
				{t("newDay", day)}
			</Marker.Label>
		</Marker.Root>
	);
}

export function SaveMark(_props: EntryRendererProps<SaveData>) {
	const { t } = useMessages(messages);
	return <Text className={styles.quiet}>{t("savesDay")}</Text>;
}

const READ = ["rules"] as const;

/** Whether and when the bot in chat `session` starts afresh each day. */
export function FreshStartSetting({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(FreshStarts, {}, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const rule = held?.data.rules.find((each) => each.session === session);
	if (held === undefined || rule === undefined)
		return <ErrorLine text={hold.kind === "failed" ? hold.error : undefined} />;
	const save = async (change: { on?: boolean; at?: string; timeZone?: string }) =>
		(await action.overlap((ctx) => held.plain.set({ session, ...change }, ctx))).kind === "done";
	return (
		<Stack gap="small" align="stretch">
			<RowList>
				<SwitchRow
					label={t("freshStart")}
					description={t("freshStartWhy")}
					checked={rule.on}
					onChange={(on) => void save({ on })}
				/>
			</RowList>
			{rule.on && (
				<div className={styles.when}>
					<Saved label={t("freshAt")} value={rule.at} save={(at) => save({ at })} />
					<Saved label={t("timeZone")} value={rule.timeZone} save={(timeZone) => save({ timeZone })} />
				</div>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

type SavedProps = {
	readonly label: string;
	readonly value: string;
	readonly save: (value: string) => Promise<boolean>;
};

/** A field saved when it loses the focus; what was typed stays until the server took it. */
function Saved({ label, value, save }: SavedProps) {
	const [draft, setDraft] = useState<string>();
	const write = async () => {
		const next = draft?.trim();
		if (next === undefined) return;
		if (next === "" || next === value || (await save(next))) setDraft((now) => (now === draft ? undefined : now));
	};
	return (
		<Input
			aria-label={label}
			value={draft ?? value}
			onChange={(event) => setDraft(event.currentTarget.value)}
			onBlur={write}
		/>
	);
}
