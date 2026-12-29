# Bots

A [Pi Roam](https://pi.dev) plugin for bots of your own. A bot is one chat that goes on for good and a memory it keeps.

- **New bot**: in the sidebar until you have one, and always in the command menu. You give it a name, and tell it in its
  chat what you want from it. The chat is an ordinary session, pinned, so it is one row in the sidebar.
- **Its project**: each bot has one, in the top-level project "Bots", with its memory as the folder. The bot's agents are
  Admin there, and in no other place by that.
- **Give it a project**: in the chat of a bot from before. It moves the chat, with all that was said, and first names what
  the chat would no longer have there: a model login, a rule, an agent network or anything else that came from its old
  place, also where another one takes its place; and who can no longer open it, as its project is Private. Until you go
  on, nothing is made, stored or moved. To go back, see [Moving a bot back](#moving-a-bot-back).
- **Start thread**: beside Send. What you typed becomes a thread that works beside the chat, also while the bot is
  answering there. It starts with the bot's memory, your text, and the chat's last messages as background (at most six,
  each cut at 1,500 characters). It takes text only, no files or mentions; a prompt template (`/name`) is filled in as
  Send does.
- **Threads**: each has a card in the chat with its state and its newest answer. Press it to open the thread beside the
  chat (on a phone, in its place) and reply there. The bot reads a thread's answer, or that it failed or was stopped, with
  your next message in the chat.
- **In the sidebar**, below Pinned: the threads that ask for you, which work, failed or have a result you haven't read.
  Five for each bot, then how many more. A bot with none takes no room.
- **All threads**, from there or from Threads in the chat: every thread, the newest first, to archive or bring back, and a
  search of their titles and of what was said in them.
- The bot can start threads too. Those show in the chat as Pi Roam's own subagents do, and their report gets an answer.
- **Memory**: what the bot always knows, its notes and its latest saves. Edit or forget a note, or undo a save.

A thread is a subagent of the bot's session (`pi.subagents`), so it can be stopped and archived as any subagent. Only a
session's agents may register one: the plugin's worker does it as them, for an owner who may write to the bot and
configure it, and only while subagents are switched on there (`threads-worker.ts`). A card written while the bot works
shows at its next step; the sidebar shows the thread at once.

Chats from before have marks where they were cut into topics ("New thread"). They and all messages stay as they were.

Only the Pi's owners see the bots' memory, and a bot's chat is private.

The bots' folders are in `~/Bots`, or the folder `PI_BOTS_FOLDER` names. Changes to a memory go through that repository's
`bin/memory`, which checks and commits them as it does for the bots. An edit is refused when the bot changed the note
meanwhile. A bot whose chat was archived or deleted is made again under the same name, with its memory.

## Moving a bot back

There is no button for it. With Pi Roam's own Move, move the chat to its old place: what came from there is back, and
nothing said is lost. It stays Private, so whoever read it before can't yet. To open it, first take the bot's own role away
in Share of its project, then turn Private off in Share of the chat. The bot still counts as having its project: "Give it a
project" doesn't come back.

## Develop

```sh
npm install --ignore-scripts
npm run check
CHROMIUM_BIN=/usr/bin/chromium npm test   # needs ~/Bots: the tests use its bin/memory
```
