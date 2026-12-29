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
- **Start thread**: beside Send. What you typed becomes a thread, a chat of its own in the bot's project, that works beside
  the main chat, also while the bot is answering there. It has the bot's memory and model, your text, and the main chat's
  last messages as background (at most six, each cut at 1,500 characters). It takes text only, no files or mentions; a
  prompt template (`/name`) is filled in as Send does. The way to the thread shows at once beside the button; its card
  comes into the chat when the bot is not answering.
- **The bot starts threads too**, with a tool of the plugin, when you ask it or the work is long. A thread starts none.
- **Access**: a thread gets a copy of the roles the bot has outside its own project, whoever starts it. See
  [Access](#access).
- **Moving a topic**: tell the bot to move one to a thread. The thread starts with those messages word for word, their images
  and files, and the bot's note, and has the same access as any thread. The chat still shows them, but the bot no longer
  has them in mind there. **Undo**, on the card, gives them back; what was said since stays, and the thread keeps its copy.
  At most 40,000 characters move, an image counting for 6,000; what is older stays, and the thread says so. The card comes
  once the bot has answered. Where the topic can't move, it stays in the chat, which says so; a thread that was half made
  for it is archived.
- **What comes back**: a thread tells the main chat its result in one short line, which the bot reads with your next message
  and does not answer. Where it says nothing itself, that is the start of its first answer.
- **In the sidebar**, below Pinned: the threads that ask for you, which start, work, need you, failed or have an answer you
  haven't read. Five for each bot, then how many more. A bot with none takes no room.
- **All threads**, from there or from Threads in the chat: every thread, the newest first, thirty at a time, to archive or
  bring back. The search finds titles and what was said; what was said in an archived one is not found until you bring it
  back. A bot's subagent threads from before it had a project are in the same list and open beside the chat as ever.
  A thread that you moved to another project says so, and opens there.
- **A start that was cut off** goes on by itself: yours while this Pi is open in your browser, the bot's when its chat runs
  again. It starts no second thread. Where you stop the bot while it starts one, or the thread or the main chat is
  archived or deleted meanwhile, the start ends, and its chat goes where nothing was said in it; one that Pi Roam doesn't
  let go stays in the list, empty.
- **A bot from before** may have instructions of its own that tell it to use subagents for long work. The tool tells it to
  start a thread all the same; if it keeps using subagents, tell it to change those instructions.
- **Memory**: what the bot always knows, its notes and its latest saves. Edit or forget a note, or undo a save.

## Access

A new thread gets a copy of the roles the bot itself has at places outside its project, so it can work there as the bot can.

- **Whoever may write to a thread acts with its access.** Share a thread only with people who may do what it may do. A
  thread with a role elsewhere is Private, and stays so while it has one.
- **Never more than the bot has.** A place the bot is kept out of, inside one it may enter, is closed to the thread too.
  Admin that was given to the bot for a while is not copied.
- **Pi Roam decides who may pass a role on**: you, or the bot, where they are Admin. Started by a bot that is only Editor
  somewhere, a thread has no role there. It starts all the same, and its Access says what is missing.
- **Access**, below the thread's text field, names the places. There you take one back, or all.
- Taking a place back never opens it by a role above it: the thread is then kept out there.
- Roles that other plugins add are not copied; its Access names them as missing. Roles on single things, rather than places,
  are not copied, and not named either.

**Afterwards.** Before each request to its model, a thread is compared with its bot over all it reaches: also a place the bot
is kept out of since, and a role the thread gave itself where it is Admin, on a place or a single thing. Where the bot has
less now, a thread that is Admin there gives the rest up itself; any other waits, says so, and goes on once you press "Take
back what is too much". It also waits, and says why, while its access can't be read, or can't be compared because the bot's
main chat is archived. A role a person gave the thread in Share is left alone, unless it is the very one the plugin gave.

**Restore.** Pi Roam's Archive takes a thread's roles away and its Restore brings them back, also where the bot has lost its
own meanwhile. Pi Roam offers a plugin no say in that, so for a moment the restored thread has the role. It can't use it: on
its new worker the check above runs before its first request and before any tool call.

What the plugin can't hold back:

- Once a request has passed, all it leads to runs to its end, a long script too, also when the bot loses a role or the thread
  has to wait meanwhile. A role that is taken from the thread itself is gone for the script as well.
- A call that Pi Roam marks as safe to repeat and that was running when the thread was archived is run again before the
  check. Those are mostly calls that read, but also some that write, such as a rename, or opening a terminal with a command.
- A thing you mention in your message is read with the thread's access as you send it.
- With this plugin switched off there is no check, and the roles stay.

## Bots without a project

A bot from before keeps working as it did until you give it a project. Its threads are subagents of its chat
(`pi.subagents`): each has a card, opens beside the chat, and is in the panel All threads, with a search. Only a session's
agents may register one: the plugin's worker does it as them (`threads-worker.ts`). They stay readable and usable after the
bot has a project; new ones are sessions then. Such a bot can't move a topic until it has a project; one that moved before
stays moved, with its card and Undo.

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

## Releases

- Threads that are sessions (#9) and the check of their access (#10) go live together, never the first alone.
- Where the version that runs can already move topics (fd95c6e), update straight to this one or a later one, to none in
  between: there a moved topic has no card and no Undo. Here it keeps both, and a move or an Undo that was under way goes
  on. `test/update.test.ts` does that update; it needs that commit, which is on the branch `feat/bot-thread-move`.

## Develop

```sh
npm install --ignore-scripts
npm run check
CHROMIUM_BIN=/usr/bin/chromium npm test   # needs ~/Bots: the tests use its bin/memory
```
