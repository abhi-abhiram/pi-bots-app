// The pane beside a bot's chat, opened by the button of its composer.
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { botsPlugin } from "./plugin.ts";

const botsWeb = plugin(botsPlugin.name);

export const MemoryPane = botsWeb.sidePart<undefined>("memory");
