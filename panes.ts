// The panes beside a bot's chat, opened by the buttons of its composer.
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { botsPlugin } from "./plugin.ts";

const botsWeb = plugin(botsPlugin.name);

export const MemoryPane = botsWeb.sidePart<undefined>("memory");
export const ThreadsPane = botsWeb.sidePart<undefined>("threads");
/** A copy beside the chat it was asked in, by its id; a tab for each. */
export const CopyPane = botsWeb.sidePart<string>("copy");
