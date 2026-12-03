# Cozy Agent Office

A cozy pixel office in your browser that shows every Claude Code chat on your computer at once:
every VS Code window, the terminal, and every Claude Code account you use.
Each chat is a character, and where it walks shows what it is doing right now.
Free agents relax in the break room with coffee, pool, table tennis and a game console, pop out to the washroom now and then,
and Miso the office cat naps in the sunniest spots, all to calm lo-fi music made live in your browser.

- **Runs only on your computer.** The office is a local web page (`http://127.0.0.1:4777`); nothing is sent anywhere, and there are no accounts, no tracking and no analytics.
- **Never gets in Claude's way.** The hook runs in the background (`async`), so Claude Code never waits for it. It never prints anything, always exits cleanly within a second, and does nothing if the office isn't running.
- **No dependencies.** Node.js 18 or later and its built-ins; all art and music are made in code.

> Cozy Agent Office is an independent project. It is not made by or affiliated with Anthropic.

![The whole office](preview/office.png)

![The break room](preview/break-room.png)

## Install

You need [Node.js](https://nodejs.org) 18 or later. Pick one way.

### As a Claude Code plugin (recommended)

In Claude Code:

```
/plugin marketplace add jali-rk/cozy-agent-office
/plugin install cozy-agent-office@cozy-agent-office
```

The plugin brings its own hooks, so there is nothing else to set up. The office starts by itself the first time a chat sends it something; open it at http://127.0.0.1:4777, or ask Claude to "open the agent office" (`/cozy-agent-office:office`).
If you use more than one Claude Code account, install the plugin in each account.

### With npm

```sh
npx cozy-agent-office install   # adds the hooks to every Claude Code account it finds (a backup is made first)
npx cozy-agent-office start     # starts the office and opens it
```

Or install it globally with `npm install -g cozy-agent-office` and use the `agent-office` command.

### From the source

```sh
git clone https://github.com/jali-rk/cozy-agent-office && cd cozy-agent-office
node cli.js install
node cli.js start
```

Want to see every behaviour without waiting for real work? `agent-office demo` opens made-up agents on port 4778.

## Commands

| Command | What it does |
|---|---|
| `agent-office start` | Start the office (if it isn't running) and open it in the browser |
| `agent-office demo` | Open a separate demo with made-up agents on port 4778 |
| `agent-office stop [demo\|office]` | Stop everything, or only the demo or only the office |
| `agent-office status` | Which accounts are watched, whether the hooks work, and every chat the office can see |
| `agent-office install` | Add the hooks to every Claude Code account (not needed with the plugin) |
| `agent-office uninstall` | Stop the office, remove the hooks and autostart |
| `agent-office autostart on\|off` | Start the office when you log in (macOS, Windows and Linux) |

Add `--no-open` to `start` or `demo` to skip opening the browser. From the source, run them as `node cli.js <command>`.

## Accounts are found automatically

Cozy Agent Office watches every Claude Code account it can find:

- `~/.claude` (the default account),
- any `~/.claude-<name>` folder, such as `~/.claude-b` or `~/.claude-work` (a second account),
- the folder in `CLAUDE_CONFIG_DIR`,
- and any folders you list in `AGENT_OFFICE_CONFIG_DIRS` (separated like `PATH`).

Open chats in all of them appear automatically. While chats from more than one account are open, each name tag shows a small
letter for its account (**A** for `~/.claude`, **B** for `~/.claude-b`, and so on); with one account the letter is hidden.
For live details (what each chat is doing right now), each account needs the hook:
`agent-office install` adds it to every account it finds, or install the plugin in each account.
A chat from an account without the hook still shows, as working or idle, using Claude Code's own list of open chats.

## Reading the office

| Place | Meaning |
|---|---|
| Library | Reading and exploring code: opening files, searching, listing folders |
| Own desk | Writing code: edits and new files |
| Engine room | Running commands, at the station for the kind of command: tests, build, servers, packages, scripts and data |
| Web desk | Researching online at a computer; when all four are taken, extra researchers use tablets |
| Plan board | Updating the plan, or a long stretch of thinking |
| Meeting room | Briefing a helper (subagent). Helpers wear caps and walk back to report when they finish |
| Another agent's desk | Messaging that chat |
| Break room | Idle agents: coffee (usually right after finishing a task), the sofa, the window, a chat, the game console, pool, or table tennis with another free agent |
| Washroom door (🚻) | An idle agent popped out for a few minutes; the light over the door is red while it's in use |

A red ring and **Needs you** mean the chat is waiting for your permission or answer.
A ✓ floating above an agent (a dark dot with a white tick, and a faint ring on the floor) means it finished a task and its
reply is waiting for you; the **✉️ new replies** button
and the **Replied, ready for you** list take you there. Clicking the agent, or sending that chat a new message, clears it.

**Going home.** An agent walks out through the front door when its chat closes. VS Code can keep a chat running in the
background long after you've stopped using it, so agents also go home after a long idle time (3 hours by default; change it
at the bottom of the side list), or when you press **🏠 Send home** in an agent's details. They come back by themselves as
soon as you use that chat again, or with **Call back**.
Name tags stay see-through so they don't clutter the view. Hover an agent or its tag to see who it is: the chat title in bold
with its project folder underneath, and a tooltip with what it's doing right now.
The lighting follows your clock: sunbeams through the windows by day, warm lamps and a soft glow from the walls in the evening.
Click a character for its details: its current step, todo list, files touched, helpers and timeline.

### Getting around

The office opens close up, wherever most of the agents are.

- Drag the office, use the arrow keys, or click or drag on the mini map in the bottom-right corner (dots: green working, red needs you, amber on a break).
- Scroll to zoom. **Whole office** (`F`) zooms out to show everything, and `H` returns to the opening view.
- The buttons in the top bar take you somewhere: **working** to the work floor, **on a break** (`B`) to the break room, **needs you** to that agent.
- Click an agent for its details; click the empty floor (or press `Esc`) to close them again.
- Hover a chat in the side list to highlight its character. Double-click a character to follow it.
- `L` cycles the name-tag modes; `K` shows or hides the map key.

### Music

Press **♫ Music** in the top bar.

- **Lo-fi (made live):** calm lo-fi made in your browser while you listen: soft piano chords, warm bass, gentle drums and vinyl crackle, with a new key and tempo for every song. Nothing to download and nothing to license.
- **My music:** plays your own audio files (MP3, M4A, OGG, WAV, FLAC) from `~/.agent-office/music`.
- **Ambience:** rain and a crackling fireplace, with their own volume.

Browsers only allow sound after you click, so if music was on last time it starts again on your first click.

## How it works, and what keeps it safe

The office never talks to Claude. It only reads what Claude Code already produces:

- **Hooks:** Claude Code runs `hook.js` on each event (a prompt, each tool call, permission requests, helpers starting and stopping). It forwards a trimmed copy to the local office and exits. It is registered as an `async` hook, so Claude doesn't wait for it, and it swallows every error.
- **Sorting commands:** most work happens through shell commands, so `classify.js` sorts each one by Claude's own description of the command and by the command itself.
- **Open chats:** Claude Code keeps a list of running chats in each account's `sessions` folder. The office reads it to show quiet chats too, and to notice when a chat closes.
- **Speech bubbles:** the short notes Claude writes between actions, read from the chat's transcript.

Built to survive Claude Code updates: the hooks are a documented feature, while the list of open chats and the transcript format are not. Every reader of those files skips anything it doesn't understand, and if one stops working the office carries on with what it still has (hooks only, or the list of open chats only). `agent-office status` shows which sources are working.

Other safety details:

- The server only listens on `127.0.0.1` and refuses requests addressed to any other host name.
- Web pages can't send it events: the hook endpoint only accepts JSON without a browser `Origin`.
- The music endpoint only serves audio files from the music folder.
- If the hook can't reach the office, it starts it in the background, at most once every 30 seconds. Set `AGENT_OFFICE_AUTOSTART=0` to turn that off.
- Hook commands use a stable path to Node.js (for example `/opt/homebrew/bin/node`, not a versioned folder), so upgrading Node doesn't break them; `status` warns if the path ever goes missing.

## Your data

Everything Cozy Agent Office keeps is in `~/.agent-office` (change it with `AGENT_OFFICE_HOME`):
an event log (`events.jsonl`, rotated at 8 MB), the server log, your music folder, and the demo's files.
The event log holds the trimmed hook events (tool names, file names, short command descriptions, the first part of your prompts); delete it any time.

## Files

| File | Purpose |
|---|---|
| `cli.js` | The commands above |
| `server.js` | Receives hook events, keeps the live model of every chat, and streams it to the browser |
| `hook.js` | The tiny script Claude Code runs on each event |
| `install-hooks.js` | Adds or removes the hook in every account's `settings.json` |
| `common.js` | Where things live; finding accounts |
| `classify.js` | Turns a tool call into a kind of work, a station and a short label |
| `public/` | The office (`office.js`) and the music (`music.js`); all drawn and played in code |
| `demo.js` | Made-up chats for the demo |
| `.claude-plugin/`, `hooks/`, `skills/` | The Claude Code plugin and its marketplace entry |

## Removing it

`agent-office uninstall` stops the office, removes the hooks from every account's settings and turns off autostart.
Other hooks in your settings are left alone. With the plugin, use `/plugin uninstall cozy-agent-office` instead.
Your `~/.agent-office` folder is kept; delete it if you want it gone.

## License

MIT. Music made by the built-in generator is yours to use however you like.
