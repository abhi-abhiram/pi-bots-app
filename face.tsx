import type { CSSProperties } from "react";
import styles from "./bots.module.css";

const COLORS = ["#2f7f9b", "#b4602b", "#5f8527", "#8a5a9e", "#a8474f", "#4f6bb0"];
const KNOWN: Readonly<Record<string, number>> = { pi: 0, work: 1, learning: 2 };

/** A bot's face, in a color of its own: a mark beside its name, which says who it is. */
export function Face({ bot }: { readonly bot: string }) {
	const sum = [...bot].reduce((total, letter) => total + letter.charCodeAt(0), 0);
	const color = COLORS[KNOWN[bot] ?? 3 + (sum % 3)];
	return (
		<svg className={styles.face} style={{ "--bot": color } as CSSProperties} viewBox="0 0 24 24" aria-hidden="true">
			<rect x="1" y="2" width="22" height="20" rx={bot === "pi" ? 10 : 5} fill="currentColor" />
			<rect x="7.5" y="9" width="3" height="6" rx="1.5" fill="#fff" />
			<rect x="13.5" y="9" width="3" height="6" rx="1.5" fill="#fff" />
		</svg>
	);
}
