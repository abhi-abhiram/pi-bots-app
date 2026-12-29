# Bots

A [Pi Roam](https://pi.dev) plugin for bots of your own. A bot is one chat that goes on for good and a memory it keeps.

- **New bot**: in the sidebar until you have one, and always in the command menu. You give it a name, and tell it in its
  chat what you want from it. The chat is an ordinary session, pinned, so it is one row in the sidebar.
- **New thread**: begins afresh in the same chat. The bot no longer sees what is above, but keeps its memory. Undo it while
  nothing was said.
- **Past threads**: lists and searches them. Pick one to go to it, or Continue to have the bot read it again and go on.
- **Memory**: what the bot always knows, its notes and its latest saves. Edit or forget a note, or undo a save.

Undo and Continue give the bot the words of a thread, at most the last 40,000 characters, not the tools it used.

Only the Pi's owners see the bots' memory, and a bot's chat is private.

The bots' folders are in `~/Bots`, or the folder `PI_BOTS_FOLDER` names. Changes to a memory go through that repository's
`bin/memory`, which checks and commits them as it does for the bots. An edit is refused when the bot changed the note
meanwhile. A bot whose chat was archived or deleted is made again under the same name, with its memory.

## Develop

```sh
npm install --ignore-scripts
npm run check
CHROMIUM_BIN=/usr/bin/chromium npm test   # needs ~/Bots: the tests use its bin/memory
```
