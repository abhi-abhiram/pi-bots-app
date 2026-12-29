# Bots

A [Pi Roam](https://pi.dev) plugin that puts your bots in the main interface. A bot is a folder with instructions and a
memory, as the `pi-bots` repository lays them out.

- **Bots in the sidebar**: a bot opens a new chat with it, and its latest chats are listed below. They are ordinary
  sessions. Every chat starts empty; the bot brings its memory.
- **A bot's memory**: the brain beside its name opens a panel over whatever you are doing, with what the bot starts every
  chat with, its notes and its latest saves. Edit or forget a note, or undo a save.
- **Setup**: the first press on a bot offers to make a project, Bots, in a place you pick, and in it one for each bot. The
  sidebar lists these too, as any project; fold Bots to put them away. Projects of those names already there are taken.
  A bot whose project was archived or deleted is set up again the same way.

Only the Pi's owners see the bots and their memory. Whoever may read a bot's project may read its chats.

The bots are read from `~/Developer/personal/pi-bots`, or the folder `PI_BOTS_FOLDER` names. Changes go through that
repository's `bin/memory`, which checks and commits them as it does for the bots. An edit is refused when the bot
changed the note meanwhile.

## Develop

```sh
npm install --ignore-scripts
npm run check
CHROMIUM_BIN=/usr/bin/chromium npm test   # needs pi-bots: the tests use its bin/memory
```
