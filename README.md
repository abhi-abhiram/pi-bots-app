# Bots

A [Pi Roam](https://pi.dev) plugin for bots of your own. A bot is one chat that goes on for good and a memory it keeps.

- **New bot**: in the sidebar until you have one, and always in the command menu. You give it a name, and tell it in its
  chat what you want from it. The chat is an ordinary session, pinned, so it is one row in the sidebar.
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
- **Move a topic to a thread**: tell the bot, such as "move the Lisbon trip to a thread". The thread starts with those
  messages word for word, with their files and images, what other agents and threads reported included, and the bot's
  note, and waits for you. At most 40,000 characters go along, an image counting for 6,000; the oldest beyond that stay
  in the chat. You still see them all in the chat; the bot no longer has them there. Undo gives them back.
- **Work for a project**: a thread, or the main chat, can hand work to a session of its own, new in a project or one that
  is there. A card there opens the session, and its answer comes back to the conversation that asked. The main chat hears
  only that a thread got a result.
- The bot can start threads too. Those show in the chat as Pi Roam's own subagents do, and their report gets an answer.
- **Memory**: what the bot always knows, its notes and its latest saves. Edit or forget a note, or undo a save.

A thread is a subagent of the bot's session (`pi.subagents`), so it can be stopped and archived as any subagent. Only a
session's agents may register one: the plugin's worker does it as them, for an owner who may write to the bot and
configure it, and only while subagents are switched on there (`threads-worker.ts`). A card written while the bot works
shows at its next step, that of a moved topic once it has answered; the sidebar shows the thread at once.

A moved topic is never deleted: its messages stay in the transcript, and an entry with Durable's context `edits` leaves
them out of what the model reads (`thread-move.ts`). It lands once the chat is quiet, neither answering nor writing a
summary. A question moved with its answer
takes the tool calls and results between them out of the chat too; the thread gets none of these, only the bot's note on
them. A question whose answer stays leaves a line in its place. Undo puts each message back in its place; those a summary has replaced since come back as text. A summary from
before the move may still mention the topic. The next request after a move or its undo reads the chat uncached from there.

Handing work on (`handoff.ts`) gives a bot nothing its main agent lacks: its role in the project decides whether it may
make a session, and Pi Roam's Agent to agent, with its switches, networks and inboxes, whether it may write to one and
read the answer. A durable task asks for the answer, at most every 30 seconds, also after a restart. Work that another
session's agent asked for is not handed on, and without a message of yours a bot hands on work at most eight times. One
session does one piece of work for a bot at a time.

Chats from before have marks where they were cut into topics ("New thread"). They and all messages stay as they were.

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
