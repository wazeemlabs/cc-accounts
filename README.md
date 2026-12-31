# cc-accounts

[![CI](https://github.com/wazeemlabs/cc-accounts/actions/workflows/ci.yml/badge.svg)](https://github.com/wazeemlabs/cc-accounts/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Use several Claude Code accounts on one computer, move a conversation from one account to another without losing it, and keep every session off accounts that are about to hit their usage limit.

```
> /account personal
  Switching to personal: this session closes and reopens on it.
```

Works in the terminal and in VS Code (also Cursor and Windsurf), on macOS, Linux and Windows (through WSL).

## Setup

You need [Claude Code](https://code.claude.com/docs/en/overview), git and python3. On Windows, follow [the Windows steps](#windows) instead.

**1. Quit Claude Code**, in every terminal and editor.

**2. Install.** Replace `work` with any short name for the account you are signed in to now:

```sh
curl -fsSL https://raw.githubusercontent.com/wazeemlabs/cc-accounts/main/install.sh | bash -s -- work
```

**3. Open a new terminal and add your other accounts**, one name each. Claude Code opens for each one: sign in with `/login`, then quit it.

```sh
cca add personal
```

**4. In VS Code**, reload the window once (Command Palette, then "Developer: Reload Window").

Done. Keep using `claude` as before.

## Everyday use

| To | Do |
|---|---|
| Move the conversation you are in to another account | Type `/account personal` in Claude Code |
| See your accounts | Type `/account`, or run `cca` in a terminal |
| Start Claude Code on a given account | `cca personal` |
| Choose the account new sessions start on when no week resets sooner | `cca use personal` |
| Bring back a project's sessions after closing your terminal windows or restarting | `cca reopen` in its folder, or in your home folder for all |

In a terminal, `/account` closes the session and reopens the same conversation on the other account, with the options you started it with. In VS Code, the conversation reopens in the same tab at once and stays connected. The status line names the account it runs on. The extension reads the account and plan it shows, the models and Remote Control only from the process it started itself, so until you reopen the tab those still show the account the tab was opened on.

A switch does not cut work short. If Claude is in the middle of a turn, or a subagent, a background command or a workflow is still running, `/account` replies at once that the switch is queued and names what it is waiting for. It does not wait for a watch (a Monitor, or the live watch on a published artifact): a watch only waits for something and never ends by itself, so the switch ends it, and the reopened conversation is told to start again any Monitor it still needs. The switch happens when the turn has ended and that work has finished; a finished task wakes the session, so the switch follows on its own. Until then the session stays on its account, and messages you send run there.

A switch keeps the session's model, effort and permission mode: the conversation reopens on the model it ran on, whether you picked it in the panel or with `/model`, at the effort of its last request, including one set with `/effort` for that session alone, and in the permission mode it was in, including one picked with Shift+Tab. A session in bypass stays in bypass, and one started with `--dangerously-skip-permissions` and moved out of bypass keeps its mode with bypass still in Shift+Tab's reach. Settings the VS Code panel set for the session alone come along too.

A conversation you reopen starts the same way. A model picked in a session lasts only as long as its process, and the VS Code panel's own pick is one setting every session shares, so after an editor restart every reopened session used to come back on that one model. The plugin records each conversation's model and effort at the end of every turn (`~/.claude-shared/accounts/models/`), and cca starts a resumed conversation with them. A `--model` or `--effort` you pass yourself wins, and a new conversation starts on Claude Code's own setting.

- `/account personal now` switches at once and stops whatever is running.
- `/account <this session's account>` cancels a queued switch.
- Scheduled wakeups (`/loop`, ScheduleWakeup, CronCreate) are not waited for. Claude Code restores them when the conversation reopens on the other account.

`claude --resume` opens a conversation on the account it last ran on, unless that account is spent (its last reading has a window at 100%); then it opens where new sessions start.

### Bringing back closed windows

`cca reopen` opens again the terminal sessions you did not leave yourself: their window or tab was closed, the terminal quit, or the machine restarted or crashed. In Ghostty on macOS (1.4 or newer, where it answers AppleScript) it rebuilds the windows as they were: the same tabs in the same order, each in its project's folder, under the name you gave the tab, on the conversation, model, effort and permission mode it had. Splits come back as splits to the right.

- It reopens the sessions of the folder you run it in and of the folders inside it: in a project's folder that project's alone, in your home folder every one. It says how many of other folders it leaves.
- When the window they were in is gone, the tabs open in the window you typed the command in, the first of them in that same tab. The set's other windows open as they were.
- Windows closed within two minutes of each other count as one set, and so does everything a restart ended. `cca reopen` opens the last set.
- `cca reopen list` shows the sets, with the sessions in each. `cca reopen 2` opens the second, and `cca reopen all` every set of the last day.
- A session closed in the middle of a turn, or while it waited for background work, is marked in the list and waits for you. `cca reopen --continue` tells those sessions to go on. Closing a window can stop the work its sessions ran in the background, `cca job` work included.
- A session you left with `/exit` or ctrl+c, or closed with `/account close`, stays closed. So does one that already runs again somewhere.
- A tab that is still there with an empty shell, as Ghostty leaves them when it restores its windows after a restart, is used instead of a new one, and a closed tab goes back into its window when that is still open.
- In another terminal, or on Linux, it prints the command that reopens each session.
- Options you gave on the command line, such as `--add-dir`, do not come back.

VS Code and the Claude desktop app bring back their own sessions.

## Staying under the usage limits

You do not need to do anything for this. Every session saves its account's five-hour and weekly usage where the other sessions can read it. When a turn ends with the session's account at 90% of its five-hour window or 99% of its week, the session moves to another signed-in account with room. It moves only between accounts of one organization, because Claude Code asks you before a conversation goes on in another; with room only there, it says so and waits for its own window to reset. It takes the account whose week resets first, since room left in a week is lost when the week resets, as long as that account's five-hour window can carry the sessions working on it: each counts 10 points against the window, scaled by what it has really spent beside the others (a session that spends twice the average counts 20, one that spends half counts 5, never under a quarter or over four times), and an account whose use plus that count reaches the bar is passed over while another has room. Among accounts whose weeks reset together it takes the one with the most five-hour room after that count, so sessions that leave one account together spread out. A session idle for half an hour counts for nothing until it works again. The move waits for the session's background work, as `/account` does. While it waits, each turn's end decides again: the move goes to another account if that one fits better now, and is dropped if nothing calls for it any more, for example once the week it was to spend has reset. A switch you asked for with `/account` is never changed this way.

A session also moves with nothing pressing on its account, when another account's week resets at least six hours before its own and has room below the take line (70% of five hours, 97% of the week). It does this only when that room would otherwise be lost: if what the accounts have been spending over the last three days would fill it before the reset anyway, with a margin of two, the session stays, because a move makes the new account read the whole conversation uncached. So a week about to reset is spent before its room is lost, and the later weeks keep theirs. An account nobody has measured yet, whose reset is unknown, never draws a session this way. And a session moves when the sessions working on its account would fill its five-hour window, use plus 10 points each reaching 90%, to an account with room by the same count. A session checks only when a turn ends, and without this many sessions sent to one account fill its five-hour window during a long turn, which then stops on the limit.

If the limit stops a turn before that happens, the session moves at once and the conversation reopens with a message telling it to carry on, so the work goes on with nobody typing. That message names any background work the move stopped. A move already waiting for background work, the balancer's or one you asked for with `/account`, also goes at once when the account stops a turn, to the account it was waiting to move to.

Two things belong to one account and do not follow a move, and the session is told so in the message it reopens with. An artifact belongs to the account that published it: to keep its link, open it on claude.ai as its owner, press Share and give the organization edit access, once per artifact (checked 2026-11-18: an account in the same organization then reads it as a writer); otherwise the session publishes its source file again as a new artifact. The Claude in Chrome extension serves the one account it is signed in to: keep a Chrome profile signed in to each account you move between, and the session picks the one for its account.

New sessions start on the account a move would pick: the one with room whose week resets first. The default account wins among accounts whose weeks reset together, and when no account's reset is known yet. `/account` and `cca` show where new sessions start now.

- The status line shows the account, its usage and how full the session's context window is, for example `account work · 5h 42%, week 10% · context 62%`, and `/account` lists every account's last reading with the total free.
- `/account usage` shows, for every account, how much of its five-hour window and its week is used and when each resets. It also shows the sessions on each account and the projects they belong to. At the bottom are the totals over the accounts that can serve a session, in Max 5x plans (a Max 20x counts four). The figures that matter: what is free now, and what is free before sessions start moving off.
- `/account dashboard` opens a pane beside the conversation with all of this and buttons in place of typing: every account with a bar for its five-hour window and its week, when each resets, and a Switch button; every running session with where it runs, how long it has been idle, its background work and its memory, and a Close button; one button that closes every session idle for over a day that runs nothing; and Refresh. Close on a session that is working or runs background work asks first (Close anyway, or Keep). Each button runs the same `/account` command you would type, and its answer shows at the foot of the pane. Minimized to a widget in the desktop app, it shows the number of sessions, their memory and this account's use.
- `/account sessions` lists every Claude Code session running on the machine, longest idle first: its tab's name, project, account, where it runs (VS Code, the desktop app, a terminal), how long it has been idle and any work it runs in the background, how long its process has been up, the memory it holds, and the processes it started (tool servers, shells) with theirs. Sessions idle for over a day are marked and their memory added up. cca closes none by itself.
- `/account close <session name or id>` ends another session's process to free its memory; the conversation stays and reopens later from the app's or the editor's list, or with `claude --resume <id>`. A session that is working, or that runs background work, is closed only with `now` after the name, since closing stops that work. `/account close stale` ends every session that has been idle for over a day and runs nothing. It never closes the session you type it in.
- An account no session has used yet counts as unused until one reports.
- Before a session gives up on moving, it asks each account that reads full whether it still is, with one short request that costs nothing while the account is spent. So an account whose limits you reset from the account itself is found within minutes, with nothing to tell cc-accounts.
- When no other account has room, the session stays and says so in its log. A session its account stopped then checks every five minutes, and goes on by itself: where it is once its own window has room again, or on another account once one has room.
- The Claude desktop app starts Claude Code itself and signs every session in with the account the app is signed in to, so cc-accounts cannot move a desktop session. It counts the session on that account, and when the account fills up the session says so in its status line and log, with the account that has room and how to go on there: reopen the conversation in VS Code and type `/account <name>`, or run `cca <name> --resume <id>` in a terminal. To move every desktop session at once, sign the desktop app in to another account.
- `CCA_BALANCE=off` turns the moves off. Readings are still saved.
- Remote Control is tied to an account. After a move, a tab's Remote Control comes back on the new account when the panel starts the conversation again, at your next message in VS Code.

### Projects that matter more

Some projects matter more than others. Give one a weight, and its sessions get more of the room:

```
/account priority 3              this project (the folder the session works in) counts as 3
/account priority 0.5 ~/scratch  a folder you care less about counts as half
/account priority                show the weights set
```

A project without a weight counts as 1, and a folder inside a weighted one takes its weight. Two rules use the weights:

- When a session picks an account to move to, each session already on an account counts by its weight. Sessions of lighter projects therefore keep off the accounts where heavier ones run, and those accounts' hours go to the heavier project.
- When an account passes 75% of its five-hour window or 95% of its week, a session of a lighter project moves off if a heavier one shares the account. The rest of the account then goes to the heavier project. It only moves to an account with plenty of room; if there is none, it stays.

The weights are kept in `~/.claude-shared/accounts/priorities.json`, which every session and account reads.

### Accounts to use less

To use one account less, for example one you share with other work, keep it spare:

```
/account spare levoro        use levoro only when no other account has room
/account spare levoro 50     the same, and never past 50% of its week
/account spare               show the spare accounts
/account spare levoro off    use levoro as usual again
```

A spare account is the last resort. No session starts or moves there while another account has room, even when its week resets first. A session already on it moves to another account at the end of a turn once one has room below the take line (70% of five hours, 97% of the week); until then it stays, so it does not move back and forth. With a cap, the account counts as full once its week reaches the cap: sessions on it leave for any account with room, and no session moves or starts there, even when every other account is full. A session already on it with nowhere to go stays and says so in its log. When the spare account is the default, new sessions start on another account, in a terminal too: when no turn has ended for an hour, cca takes the plugin's last choice, or the first account that is not spare, in place of the default. `cca usage` shows every account's use in a terminal, with the spare ones marked. The cap also bounds what the account adds to the day's supply for budgets and what `/account usage` counts as free before moves. The settings are kept in `~/.claude-shared/accounts/spare.json`.

### Budgets, so every project lasts the week

Weights decide who gets an account's room; budgets decide how much each project may spend in a day, so that one project cannot use up the week before another has had its share. A budget is in points, one percent of a Max 5x week, per UTC day:

```
/account budget 35 ~/Documents/Studio   the studio's sessions may spend 35 points a day
/account budget 4                        this project may spend 4 a day
/account budget                          show every project's budget, spend and standing today
/account budget 0 ~/Documents/Studio    remove it
```

Each day the accounts supply so many points: each account's room below the leave line, spread evenly until its week resets, plus a fresh week's share once it has. A project with a budget gets its budget. The projects without one share what is left, by their weights. A project may spend its allowance a quarter of a day ahead of the clock, so a burst at the start of the day is not parked at once.

Every session counts what its turns cost (input, cached and output tokens, weighted by model: Opus 1, Fable 2, Sonnet 0.6, Haiku 0.2, and cache reads at a tenth), and the accounts' own readings say what those tokens come to in points, so spend is counted in the same unit as the budgets. A project that has spent more than its allowance so far is over budget: its sessions are parked between turns. A parked session's tool calls are refused with a line saying how much was spent, how much was allowed and when the day turns. Only GetGoal and PauseGoal still run, so a session with a `/goal` pauses it rather than looping on refused turns until the day turns. Once its project is within its allowance again, because the allowance caught up, the day turned, or a budget or weight was changed with `/account` or in `budgets.json`, a session whose work was refused is told to carry on and goes on by itself: within a minute, or at once when `/account budget` or `/account priority` lets it go on. A session parked at a turn's end with nothing refused had finished its turn and is not prompted. A turn in flight is never cut. Sessions the Claude desktop app opens without a folder each start in a scratch folder of their own under `~/Library/Application Support/Claude/scratch-workspaces`. While any budget is set, they count as one project, that folder, with a default budget of 5 points a day, so they keep working when the budgets set take everything the accounts supply. `/account budget <points> "~/Library/Application Support/Claude/scratch-workspaces"` changes it; 0 brings the default back. With no budget set, nothing is parked. `CCA_BUDGET=off` turns parking off; spend is still counted.

A client that calls Claude outside a Claude Code session, such as an LLM bridge signed in to one of the accounts, counts its calls with `cca spend` after each one:

```
cca spend <model> <input> <output> <cache_read> <cache_write> --project <folder> --account <name or email>
```

The call's tokens then count in the project's budget and in the readings' calibration, like a session's turns. Without this, a bridge's use raises an account's reading with nothing counted beside it, and every project's tokens read as more points than they are. An account only a client uses gives no readings, since only Claude Code sessions report them; its calls still count in their project's budget, and stay out of calibration that day. `cca spend` exits 2 when it refuses the call (an account no name or email matches, a count that is not a whole number, a project that is not an absolute folder); a model it does not know is kept and weighed as Opus, as a session's turns are.

`/account usage` ends with the budgets table. The files: `budgets.json`, `spend/<day>/<session>.json` (`client-<account>-<digest>.json` for `cca spend`) and `calibration/<day>/<account>.json` under `~/.claude-shared/accounts`.

## What it does

Claude Code keeps one login per config folder, and each folder keeps its own conversations. cc-accounts gives each account its own folder and shares these between all of them:

- your conversations, so any account can continue any of them;
- the list of running sessions;
- everything of yours Claude Code reads from its config folder: `settings.json`, `CLAUDE.md`, `agents`, `commands`, `keybindings.json`, `rules`, `output-styles`, `themes`, `workflows`, `loop.md` and the skills in `~/.claude/skills` (add a name, or stop sharing one with `-<name>`, in `~/.claude-shared/accounts/share.conf`). Make or change them anywhere: every account links to the copy in `~/.claude`; remove a skill there, not through an account's link;
- each conversation's task list and agent team;
- folder trust, so a folder you trusted on one account does not ask again on another, and the startup dialogs you answered once (Claude Code's onboarding, Claude in Chrome's, your organization's settings notice), so a session moved or reopened on another account starts without waiting for a key (set `CCA_TRUST_SYNC=off` to stop both).
- your MCP servers. The user ones live in one file, `~/.claude-shared/mcp.json`, which every session cca starts loads; edit it to add, change or remove a server. One you add with `claude mcp add --scope user` on any account is moved into it at the next start. A project's local servers and your answers about its `.mcp.json` servers are synced: a change on one account reaches the others when they next start. `CCA_MCP_SYNC=off` stops cca moving and syncing them; the file is still loaded.
- the preferences VS Code's Claude in Chrome and memory dialogs save, which Claude Code keeps per account: a change in either dialog is applied to every account.

It also keeps the conversations small. Claude Code resumes a compacted conversation from its last compaction, but keeps everything before it in the file, and screenshots pile up in conversations and their subagents' files; on one machine they came to 30 GB, a single conversation to 2.3 GB, which an editor or the desktop app reads whole to open it. So each session prunes, when it starts, every conversation file of 64 KB or more that changed since the last look, and its own after it compacts (it looks for a new compaction in the file at each turn's end): what came before the compaction before last goes, apart from the messages that compaction kept and any a fork started from, so the stretch the last compaction summarised stays readable when the summary points back to it; every image but the newest five of a file becomes a line saying it was removed, and so does the copy a tool's result keeps of it; and once a conversation has been idle for an hour its request log goes, a copy of each request Claude Code keeps only to resend it byte for byte while the prompt cache lasts. Titles and file history stay. It runs beside the session, which does not wait for it; `CCA_PRUNE=off` stops it. Rewinding to a point before the compaction before last is no longer possible once it has run.

On macOS it also shows the pictures Claude reads or sends you in the transcript, under the tool's row, and plays the videos and sounds it sends you there on a press. Ghostty and kitty draw the picture and the video itself; other terminals show the path. Videos need ffmpeg.

It keeps each session's memory down too. Claude Code holds what a session built up in memory until its process exits: sessions a day old were measured at 380 to 670 MB, fresh or resumed ones at 130 to 170 MB. So after each compaction a session cca started restarts in place on the same account, once its turn has ended. A resumed conversation starts from its last compaction, so nothing is lost. A page open in a Playwright browser (its MCP server closes it with the session), a subagent or workflow, or a background shell still working, holds the restart until a later turn's end. A watch, or a shell that only waits (nothing under it but a shell, `sleep`, `tail`, `grep` or `cat`, with no output for ten minutes and no CPU), is ended, and the reopened conversation is asked to start it again. Every background Bash call runs as a cca job, outside the session: once the permission check has allowed the command, the plugin runs the same command, byte for byte, through `cca job run`, and the session's shell only follows it. A restart or a move ends that shell, leaves the work running, and tells the reopened conversation to follow it again with `cca job attach <id>`. Stopping the shell in the session stops the work too. `CCA_JOB_WRAP=off` runs background calls as Claude Code does. Scheduled prompts come back by themselves. A draft in the prompt box is put back, and one line says what the restart freed. `CCA_COMPACT_RESTART=off` stops it.

Sessions find each other by their job. Claude Code names a session from its first prompt unless you rename it, so a session that took on another job keeps a name about its first one, and a peer looking for it by its job finds nothing. Each session now keeps a short title (two to five words for its role, such as "Quality Control") and one line on what it is doing, set by the session itself with the `describe_session` tool; each start reminds it to set them, or to check them when it has. `/account title <title>` sets the title yourself, and the session keeps it. ListAgents is followed by a table of every running session: its title, name, project, state and line. A SendMessage to a title reaches the one session that holds it; a name Claude Code knows itself is never readdressed, and a title two sessions hold is refused with both named. Titles survive a restart, a move and a resume.

Plugins follow the shared `settings.json`: each account installs the plugins it enables when it starts. Each account keeps its own login and its claude.ai connectors.

How it works, and every file it writes: [docs/how-it-works.md](docs/how-it-works.md).

## Windows

Use cc-accounts inside WSL (Windows Subsystem for Linux), with Claude Code installed in WSL too.

1. If you do not have WSL, run `wsl --install` in PowerShell and restart.
2. Open your WSL terminal (for example Ubuntu) and install Claude Code there: `curl -fsSL https://claude.ai/install.sh | bash`.
3. If you use VS Code: install its "WSL" extension and open a folder in WSL once ("WSL: Connect to WSL"), then close VS Code.
4. Follow [Setup](#setup) in the WSL terminal.

Claude Code installed directly on Windows (from PowerShell or CMD) is not supported yet: folder links, process signals and the editor wrapper work differently there. Native support is tracked in [issue #1](https://github.com/wazeemlabs/cc-accounts/issues/1).

## Update and uninstall

To update, run the install command again without a name:

```sh
curl -fsSL https://raw.githubusercontent.com/wazeemlabs/cc-accounts/main/install.sh | bash
```

Running sessions load the updated plugin once their turn ends: `CLAUDE_CODE_PLUGIN_DIR_WATCH=1` in `~/.claude/settings.json`, which install sets, has Claude Code watch the plugin's folder, including in the desktop app, which does not by default. A session that started before the setting was there reads it at its next start; until then, `/reload-plugins` loads the update.

To uninstall:

```sh
cca uninstall
rm -rf ~/.local/share/cc-accounts
```

Your accounts and conversations stay where they are.

## Good to know

- A `/login` ends after a while and cannot renew itself. A session that fails on it moves to another account; sign in on the first again (`cca <name>`, then `/login`) and sessions move there again from its next response. For work nobody watches, `cca token <name>` runs the account on a one-year token from `claude setup-token`, kept in the macOS Keychain (elsewhere, a file only you can read in `~/.claude-shared/accounts/tokens/`). Claude Code allows that token model requests only: on such an account Artifacts, Remote Control, claude.ai connectors and the Chrome tools do not work, so keep the accounts you use them on signed in with `/login`.
- Installed a new editor, or connected VS Code to WSL or a remote machine, after setup? Run `cca init` again with your first account's name (`cca init work`). It only adds what is missing.
- `/account` uses Claude Code's plugin API, which is in early access (tested with Claude Code 2.1.305). If your Claude Code does not load the plugin, everything else still works, and `cca personal --resume <conversation id>` moves a conversation by hand.
- When switching in a terminal, options such as `--model` and `--add-dir` carry over. The first prompt and one-time options such as `--print` and `--worktree` do not; cca says what it left out.
- If your editor's settings file has comments, setup does not rewrite it and prints the line to add instead.
- In an editor, a conversation with no saved permission mode starts in Manual mode, and the session list also shows sessions started by scripts. The Claude Code extension does this whenever a process wrapper is set.
- Sessions on claude.ai (cloud sessions) belong to one account and are not shared.
- Claude Code run directly, not through `claude` or `cca` (for example `~/.local/bin/claude` in a script), does not load `~/.claude-shared/mcp.json`. Add `--mcp-config ~/.claude-shared/mcp.json` to such a run.
- Prompt history (the up arrow) and plan files stay on the account that wrote them. After a switch, the plan is still in the conversation.
- The editor's plugin manager and its claude.ai design sign-in run on the account new sessions start on, because nothing tells cca which panel asked.
- cc-accounts relies on parts of Claude Code that are not documented, and a Claude Code update can change them. CI checks it against the latest Claude Code every week.

## All commands

| Command | What it does |
|---|---|
| `cca` | List the accounts. `*` marks where new sessions start: the default, or another account while the default is low on room or another account's week with room resets sooner. |
| `cca <name> [claude options]` | Run Claude Code on `<name>`. |
| `cca add <name> [folder]` | Add an account. Its folder defaults to `~/.claude-<name>`. Running it again for an account relinks what it shares. |
| `cca use <name>` | Start new sessions on `<name>` while it has room and no other account's week with room resets sooner. |
| `cca which [claude options]` | The account `cca run` with those options would start on, starting nothing. For programs that run Claude Code through cca, such as a runner retrying a print run that its account refused. |
| `cca usage` | Every account's last five-hour and weekly use (the share spent, not the share left), when each resets, how old the reading is, and which accounts are spare. |
| `cca remove <name>` | Stop using `<name>`, for a plan that ended: no session starts or moves there. Its folder and login stay, so `cca add <name> <folder>` brings it back. |
| `cca token <name>` | Run `<name>` on a long-lived token: run `claude setup-token` signed in to that account, then paste the token here (it is not shown). For unattended work, since a `/login` ends after a while and such a session can only make model requests. `cca token <name> --remove` goes back to `/login`. |
| `cca init <name>` | Set up, naming the account you are signed in to now. The installer runs this. |
| `cca uninstall` | Undo setup's changes to your shell, settings and editors. |
| `cca reopen [--continue] [list \| all \| <number>]` | Reopen the terminal sessions of this folder and those inside it whose windows were closed or that a restart ended, each in the window and tab it was in (Ghostty on macOS). |
| `cca job run '<command>'` | Run work outside the Claude Code process, so a restart after compaction or a move to another account does not end it; every background Bash call already runs this way. `cca job attach <id>` follows it again, `cca job stop <id>` stops it, `cca job list` lists the jobs. |
| `cca version`, `cca help` | |
| `/account` | In Claude Code: list the accounts with their last usage readings. |
| `/account <name>` | In Claude Code: move this conversation to `<name>` once its turn and background work have finished. |
| `/account <name> now` | In Claude Code: move it at once, stopping that work. |
| `/account default <name>` | In Claude Code: start new sessions on `<name>` while it has room and no other account's week with room resets sooner. |
| `/account usage` | In Claude Code: what is used on every account, when it resets, and where each project's sessions run. |
| `/account title [<title> \| off]` | In Claude Code: show this session's title, set it yourself (the session keeps it), or let the session set its own again. |
| `/account priority [<weight> [<folder>]]` | In Claude Code: show the project weights, or set this project's (or a folder's). |
| `/account budget [<points a day> [<folder>]]` | In Claude Code: show every project's budget and spend today, or set this project's (or a folder's); 0 removes it. |
| `/account spare [<name> [<cap %> \| off]]` | In Claude Code: show the spare accounts, keep one spare (used only when the others are full, and never past the cap), or use it as usual again. |

Environment variables: `CCA_BALANCE=off` stops sessions moving off accounts that are nearly spent, `CCA_BUDGET=off` stops sessions being parked over budget, `CCA_PRUNE=off` stops conversations being pruned to their compaction before last and newest images, `CCA_TRUST_SYNC=off` stops folder trust and answered startup dialogs syncing, and `CCA_MCP_SYNC=off` stops cca moving user MCP servers into the shared file and syncing per-project ones, and `CCA_JOB_WRAP=off` stops background Bash calls running as cca jobs. `CCA_TOKEN_STORE=keychain` or `file` picks where `cca token` keeps a token. `CCA_ROOT` and `CCA_SHARED` move cc-accounts' own folders (by default `~/.claude-shared/accounts` and `~/.claude-shared`). For the installer, `CCA_REF=v0.1.1` installs a given release and `CCA_HOME` changes where it installs.

## Use only your own accounts

Use cc-accounts only with accounts you are allowed to use, and follow the terms of each one.

cc-accounts is not affiliated with or endorsed by Anthropic. Claude and Claude Code are trademarks of Anthropic.

## Contributing

Bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
