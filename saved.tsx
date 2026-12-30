// A field that saves itself.
import { Input } from "@earendil-works/elanor-react";
import { useState } from "react";

type SavedProps = {
	readonly label: string;
	readonly value: string;
	readonly save: (value: string) => Promise<boolean>;
};

/** A field saved when it loses the focus; what was typed stays until the server took it. */
export function Saved({ label, value, save }: SavedProps) {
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
