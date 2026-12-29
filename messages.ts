// The bots plugin's texts people read.
import { botsPlugin } from "./plugin.ts";

export const messages = botsPlugin.messages({
	en: {
		newBot: "New bot",
		newBotWhy: "It gets one chat and its own memory. Tell it what you want from it there.",
		name: "Name",
		make: "Make bot",
		cancel: "Cancel",
		close: "Close",
		badName: "Use at least one letter from a to z, or a digit",
		taken: (name: string) => `You already have a bot called ${name}`,
		nowhere: "You can't make a chat anywhere on this Pi.",
		noFolder: (folder: string) => `The bots' folder is missing: ${folder}`,
		ownersOnly: "Only this Pi's owner can open the bots",
		newTopic: "New thread",
		topicFrom: (title: string) => `Back to “${title}”`,
		takenBack: "New thread undone",
		startThread: "Start thread",
		threadPlain: "A thread starts from text only. Take out the files and mentions, or use Send",
		threadsOff: "Subagents are switched off for this bot, so it can't start threads",
		threads: "Threads",
		allThreads: "All threads",
		moreThreads: (count: number) => `${count} more`,
		searchThreads: "Search your threads",
		titlesOnly: "Pi's search is off, so only titles are searched.",
		noThreads: "No threads yet. Type a message and press Start thread.",
		noMatch: (query: string) => `Nothing about “${query}”`,
		archiveIt: "Archive",
		archiveThread: (title: string) => `Archive “${title}”`,
		restore: "Restore",
		restoreThread: (title: string) => `Restore “${title}”`,
		threadsOf: (bot: string) => `${bot}'s threads`,
		openThread: (title: string, state: string) => `Open thread “${title}”: ${state}`,
		working: "Working",
		newResult: "New result",
		isNew: "New",
		done: "Done",
		waiting: "Waits for you",
		failed: "Failed",
		stopped: "Stopped",
		putAway: "Archived",
		workingWhy: "Works on its own. You can keep chatting here.",
		background: (count: number) =>
			count === 1 ? "Knows the chat's last message" : `Knows the chat's last ${count} messages`,
		movedHere: (count: number) =>
			count === 1 ? "1 message moved here from the chat" : `${count} messages moved here from the chat`,
		leftOut: (count: number) =>
			count === 1
				? "1 older message was too much and stayed in the chat."
				: `${count} older messages were too much and stayed in the chat.`,
		you: "You",
		theBot: "The bot",
		itsNote: "The bot's note",
		movedOut: (count: number) =>
			count === 1
				? "1 message moved to this thread. The bot goes on with it there."
				: `${count} messages moved to this thread. The bot goes on with them there.`,
		copiedOut: (count: number) =>
			count === 1
				? "1 message copied to this thread. It stays here too."
				: `${count} messages copied to this thread. They stay here too.`,
		undoMove: (title: string) => `Undo moving “${title}”`,
		moveUndone: "Undone: the bot has these messages in this chat again.",
		movedBack: (title: string) => `“${title}” is back in this chat`,
		memory: "Memory",
		always: "Always known",
		alwaysWhy: "The bot knows this in every thread.",
		onlyNotes: "Nothing yet, apart from the list of its notes.",
		notes: "Notes",
		notesWhy: "The bot opens these when it needs them.",
		noNotes: "No notes yet. The bot adds them as you chat.",
		archive: "Archive",
		saves: "Latest changes",
		noSaves: "Nothing saved yet.",
		edit: "Edit",
		editNote: (name: string) => `Edit ${name}`,
		save: "Save",
		forget: "Forget",
		forgetNote: (name: string) => `Forget ${name}`,
		undo: "Undo",
		undoSave: (what: string) => `Undo: ${what}`,
		changed: "The bot changed this meanwhile. Copy your text, then open it again",
		gone: "That isn't there any more",
		refused: (why: string) => `Not saved: ${why}`,
		notUndone: (why: string) => `Not undone: ${why}`,
	},
});
