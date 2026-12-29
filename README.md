# Bots

A [Pi Roam](https://pi.dev) app for personal bots: folders with instructions and a memory, as the `pi-bots` repository
lays them out. Open it from **Bots** in the sidebar.

- **New chat**: pick a bot and write. Every chat starts empty; the bot brings its memory. The first time, the app makes
  the bot's project, in a place you pick, or takes the project of that name already there.
- **Past chats**: go back to one and carry on.
- **A bot's page**: what it starts every chat with, its notes and its latest saves. Edit or forget a note, or undo a save.
- **Today**: opens the Goals app (`abhi.goals`).

Only the Pi's owners can open it. The chats are ordinary sessions in the bots' projects, so whoever may read a project
may read its chats.

The bots are read from `~/Developer/personal/pi-bots`, or the folder `PI_BOTS_FOLDER` names. Changes go through that
repository's `bin/memory`, which checks and commits them as it does for the bots. An edit is refused when the bot
changed the note meanwhile.

## Develop

```sh
npm install --ignore-scripts
npm run check
CHROMIUM_BIN=/usr/bin/chromium npm test   # needs pi-bots: the tests use its bin/memory
```
