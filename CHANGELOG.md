# Changelog

All notable changes to cc-accounts are listed here. Versions follow [Semantic Versioning](https://semver.org).

## 0.49.1 (2027-01-01)

- A session no longer moves by itself to an account of another organization. When its account ran out it took any signed-in account with room, but Claude Code stops a conversation resumed in another organization at "This session belongs to another account" and asks, so the session sat there until somebody came. It now goes only to accounts of its own organization. With none free it stays, says which account elsewhere has room, and goes on by itself when its own window resets. A resume that cca starts on another account because the last one is spent keeps to the same rule. New conversations still start on any account.
- `/account <name>` still goes to another organization when you ask, and says that Claude Code will ask before the conversation goes on there.

## 0.49.0 (2026-12-29)

- `cca reopen` brings back the sessions of the folder you run it in and of the folders inside it. In a project's folder it opens that project's alone, in your home folder every one, and `list`, `all` and the numbers follow the same rule. It opened every project's sessions wherever it was run. It says how many of other folders it leaves.
- When the window the sessions were in is gone, their tabs open in the window you typed the command in, and the first of them starts in that same tab. They opened in a new window and left yours beside it with an empty shell. The set's other windows open as they were.
- Typed in a tab Ghostty restored after a restart, the command brings back the session that ran in that tab. It opened it in another one.

## 0.48.6 (2026-12-29)

- A terminal session that hangs while it quits for a move or a restart no longer holds its tab for good. Claude Code had printed "Resume this session with" and left the session list, but its process never ended, so cca waited for ever and other sessions could not reach the conversation. It happens when macOS's `fseventsd` is stuck, as after an external disk goes away: Claude Code waits for it to close its file watches. The plugin now starts a guard as the session ends: a process still there after 30 seconds gets SIGTERM, and SIGKILL 5 seconds later, and cca reopens the conversation. An `/exit` that still asks something is not cut.

## 0.48.5 (2026-12-27)

- `cca job stop` no longer risks stopping another program. A restart of the computer ends a job without its end being written, and its pid can then belong to anything. A job now counts as running only while a process of its own is there. `cca job list` had shown such a job as running.
- `cca job attach` to a job a restart ended, and a follower whose supervisor was killed, print the output and say that the end is not known. They waited for ever.
- Folders of jobs that never wrote their end are cleared after a week, like those of the others. They were kept for good.
- Sessions on Team, Enterprise and managed accounts are reminded of their title at the start. Claude Code's `cc-plugin-sec-default` keeps the event from the plugin's module there, so no such session was ever asked to set a title. The reminder is a command hook now, which runs on every account.
- A move or a restart of a conversation with a large transcript no longer passes on messages from other sessions that it had already read. The plugin read the last 8 MB of the transcript and was given the first 4 MB of that, without the newest rows. It now reads only the rows a message leaves.
- A move that could not end a VS Code session takes the keep off its cca jobs again. Stopping such a job later left its work running.
- A session started with `--tools ""` no longer reports that it could not offer `describe_session` or take its scheduled prompts off.

## 0.48.4 (2026-12-27)

- A session cut off by a usage limit moves to another account again after a long turn with background work. Every move failed with `could not keep cca job <id>: … No such file or directory`, the balancer's and `/account <name> now` alike. The plugin noted each background task when it started, and only the end of a turn that ran its Stop hook took finished ones off. A usage limit skips that hook, so every task of the turn stayed listed as running, and the move tried to keep a finished job whose folder was gone. Ended work is now taken off whenever a move is judged: by the notification Claude Code writes to the transcript as a task ends, and by the TaskStop calls, which send none.
- `/account <name>` no longer waits for work that has already ended, nor counts it in what it stops or keeps.
- A job that ends in the moment before a move keeps it does not stop the move. The reopened conversation is told that it ended and where its output is.

## 0.48.3 (2026-12-25)

- A restart after compaction waits while the conversation has a page open in a Playwright MCP browser. The server closes a session's pages when its process ends, so a restart closed a filled-in form that waited for the person's yes. The session restarts at the end of the turn in which its last tab is closed (`browser_tabs` close, or `browser_close`).
- A move to another account still goes at once, since the account may have nothing left. When it starts the conversation again, it now says that the pages were closed and to check what was already sent.

## 0.48.2 (2026-12-24)

- An update of the plugin no longer leaves an idle session believing a turn runs. A reload waits for the turn to end and starts 20 ms after it, before the last load had saved the end, so the new load counted a turn that never ended. That session then held every queued `/account` move and every restart after compaction for good, did not go on by itself when its account had room again, and was listed by `cca reopen` as cut off mid-turn. The plugin now keeps whether a turn runs, not a count, saves its end first, and takes Claude Code's word that a session is idle. Sessions already stuck come right with this update.
- `cca reopen` puts a closed tab back into its window when that window is still open. It opened a new window for it.
- A machine shut down at night and started in the morning gives one set. Sessions that could say they closed and those that could not were hours apart, in two.
- A session cca is starting again at that moment, for a move or after a compaction, is not taken for a closed one, which would have opened its conversation twice. Nor is one whose reopened tab takes more than two minutes to start.
- `cca reopen all` types into a tab once, though sessions of two sets ran in it.
- When Ghostty stops halfway, only the sessions it did not open are printed as commands and stay on the list.
- A session cut off mid-turn, reopened and closed again before it went on is still marked.
- A session that crashed is dated by when it was found gone, so it no longer joins a window closed hours later.

## 0.48.1 (2026-12-24)

- `cca reopen` never types into a tab that runs another session. It reuses a tab that is still there with an empty shell, and told a shell by its program's name. cca is itself a bash script, so a tab where one session crashed and another was started since looked empty, and the command would have gone into the running conversation. A shell now counts only with no script and no command to run, a tab two closed sessions ran in is used once, and a half-typed line at the prompt is cleared first.
- A session stopped with Esc and closed later is no longer listed as cut off mid-turn, nor told to go on by `--continue`. The mark was the turn's missing Stop hook, which Esc skips too. The session's own record now says whether a turn was running.
- A session that waited for background work when it was closed is listed as such, and `--continue` tells it to go on. Nothing else would have woken it.
- A session killed before it could record its closing joins the closing it was part of. It was dated by its last turn, so one idle for hours landed in a set of its own.

## 0.48.0 (2026-12-24)

- `cca reopen` brings back the terminal sessions whose windows were closed, or that a restart or a crash ended. In Ghostty on macOS it rebuilds the windows: each session in its own tab, in the order they were in, in its project's folder, under the name you gave the tab, with its model, effort and permission mode. Reopening a dozen sessions meant a dozen `claude --resume` lists, each to be searched for the right conversation. The plugin now keeps a record of every conversation on a terminal's screen (`accounts/open/`) and asks Ghostty where its tabs are. A session you leave with `/exit`, ctrl+c or `/account close` is not brought back. `cca reopen list` shows what was closed and when, `cca reopen <number>` and `cca reopen all` open other sets, and `--continue` tells the sessions cut off in the middle of a turn to go on. In another terminal it prints the command for each session.

## 0.47.4 (2026-12-22)

- A switch no longer waits for a background shell that only follows a cca job. Every background Bash call has been a cca job since 0.42.0, so a move, the balancer's included, waited for each job's whole run: a session following long test runs stayed queued on an account it was spending while the switch never came. The switch now keeps the job running, stops its follower, and tells the reopened conversation to run `cca job attach <id>`. A job that cannot be kept holds the switch as before. `/account` says how many jobs it keeps.
- On Linux a cca job whose follower was stopped took the whole 10-second grace and a KILL to stop, even when it ended at once on TERM. The supervisor waited for the job's process group to empty while the work, its own unreaped child, still counted in it. It now reaps the work while it waits.

## 0.47.3 (2026-12-21)

- A parked session with a `/goal` set no longer loops. Its goal started a new turn after every turn that ended unmet, and each one ended at its first refused call or with a line saying it was still parked, so the session spent tokens on refusals until the day turned. GetGoal and PauseGoal now run while parked, and the refusal tells the session to pause a set goal before it stops.

## 0.47.2 (2026-12-19)

- A conversation picked with `/resume` in a running session opens there when another account of the same organization started it. 0.47.1 gave it to the session's account from the `session.load` hook, but `/resume <id>` and the picker read the conversation, its owner included, before they raise that event, and the load wrote the old owner back as a new row: the session still stopped at "This session belongs to another account". When the hand-over changed the conversation, the hook now vetoes that load and loads the same id again once `/resume` has ended and the session is idle; that load reads the file as it is now. A turn started before then drops the reload and says how to open the conversation.

## 0.47.1 (2026-12-15)

- A conversation picked with `/resume` inside a running session goes on there when another account of the same organization started it. cca gave a conversation to its new account only when it started Claude Code with `--resume <id>`, so one picked in a running session stopped at "This session belongs to another account" at its first message. The plugin now runs the same hand-over (`own.py`) from a `session.load` hook before Claude Code loads the conversation (`plugin/hooks/own.ts`).

## 0.47.0 (2026-12-12)

- A switch keeps the session's permission mode, the one picked with Shift+Tab included. The new process started in the mode its first launch named, so a session in bypass came back asking before every command, and one moved out of bypass came back in it. The plugin writes `mode <mode>` beside the model and effort, and cca starts the new process with `--permission-mode` in its place. `--dangerously-skip-permissions` is replaced by `--allow-dangerously-skip-permissions` there, so Shift+Tab still reaches bypass. In VS Code the panel's own `set_permission_mode` is no longer replayed over it.

## 0.46.2 (2026-12-12)

- A picture, video poster or sound length under a tool row is prepared on a timer, outside the draw that first asked for it. The engine abandons a draw when a newer draw of the same row replaces it, and the commands that draw started end with it. A copy made inside a draw failed with "$.process.run(getconf) aborted", and the plugin then kept that failure for the file for the rest of the session. Every draw now waits on the one job, the rows are drawn again when it settles, and only a real failure, such as a file sips cannot read, is kept.

## 0.46.1 (2026-12-11)

- `describe_session` answers with its text. It returned an object, which Claude Code refuses as a registered tool's result, so the first live call failed.

## 0.46.0 (2026-12-11)

- Sessions find each other by their job. Each keeps a short title and one line on what it is doing, set by the session with the new `describe_session` tool (it asks no permission, since it writes only the conversation's own file) and kept per conversation in `~/.claude-shared/accounts/roles`, so a restart, a move or a resume keeps it. Each start reminds the session to set them, or to check them. `/account title <title>` sets the title yourself; `off` hands it back. ListAgents is followed by a table of every running session with its title, name, project, state and line. A SendMessage to a title reaches the one running session that holds it: a name Claude Code resolves itself (a registry name, an agent of the session) is never readdressed, a session never reaches itself, and a title two sessions hold is refused with both named. On 11 Dec 2026 a session told its owner that the Quality Control session was not running, because Claude Code had named it after an unrelated task.

## 0.45.1 (2026-12-11)

- `cca job run` runs the command with the caller's umask. The job folder's private 077 leaked into the work, so `make ship` extracted its tree 600/700 and the deployed web image could not read its own public files.

## 0.45.0 (2026-12-10)

- A move or a restart of a session with scheduled prompts (CronCreate, ScheduleWakeup, /loop) no longer stops at Claude Code's "Background work is running" dialog, forks the conversation or loses the prompts. Before the exit the plugin writes them to a private file and deletes them, so the exit asks nothing. Claude Code's resume sets them again under their old ids; the reopened process checks, sets any it missed itself, each once, and then tells the conversation their new ids. A one-shot that came due meanwhile fires once. A crash between the two is recovered from the file at the next start, and a move whose exit fails sets them again at once.
- `CLAUDE_CODE_DISABLE_BG_EXIT_HANDOFF` is no longer set: a live check showed the dialog, the fork and the loss with it set.

## 0.44.2 (2026-12-10)

- Two identical messages from one peer, both unread, both reach the follow-up of a move or a restart. 0.44.1 dropped every unread message whose text appeared anywhere in the transcript's end, so an earlier "Approved: push" read the later ones too, and a stored row marked every identical copy read. A session gets no delivery id, so each text's deliveries are now counted from the rows written after its first copy arrived, and those read its earliest copies.

## 0.44.1 (2026-12-10)

- A message from another session that the conversation already read is no longer carried into the follow-up of a move or a restart. Reading was judged only by the `session.append` hook, and a plugin that runs first (cc-plugin-sec-default) answers that event without passing it on, so every message would have come back after a restart. The exit now also reads the end of the transcript and drops each message a stored row or a dequeued record already carries. A message still waiting in the queue is carried.

## 0.44.0 (2026-12-10)

- A move or a restart no longer leaves a second live copy of the conversation. Claude Code 2.1.341 ends a process that holds session-only scheduled prompts (CronCreate, /loop) by handing the conversation to a background session under a new id, which keeps running, and cca then reopened the conversation too. On 2026-12-10 two sessions ran twice this way and acted on the same messages. cca now starts every session with `CLAUDE_CODE_DISABLE_BG_EXIT_HANDOFF=1`, so the exit only records the scheduled prompts, and the resume sets them again.
- A reopened conversation checks its transcript for such a hand-off by the exit that reopened it. If the copy is still running, it says so in the session log, naming the copy and its socket. It never ends the copy.

## 0.43.0 (2026-12-10)

- A message from another session that reached this session but was not read yet survives a move or a restart: the plugin keeps each one in a file only the user can read, takes it off once the conversation has stored it, and puts what is unread in the reopened conversation's follow-up. Message text is never logged.
- A message sent to the socket a session had before it moved goes to where that conversation runs now. When the conversation runs nowhere, the send is refused with a reason, even if another session now holds that socket through a reused pid, so a reply never reaches the wrong session. An address the session never received from is sent as given.
- Limit: a message delivered during a move arrives with the follow-up, so it may come before or after messages sent later to the new socket.

## 0.42.0 (2026-12-10)

- Every background Bash call runs as a cca job, so a restart after compaction or a move to another account no longer ends background work or waits for it. Once the permission check has allowed the model's command, the plugin runs the same call with the command passed byte for byte to `cca job run` in a quoted heredoc, and every other field as given, the sandbox setting included. The check judges the model's own text; the wrapped text carries it in plain sight. A call the wrap cannot serve runs as it was, and the session log says why. `CCA_JOB_WRAP=off` turns it off.
- `cca job run` takes the command on stdin, keeps it in a file only the user can read, and runs it as the Bash tool does: in the same folder and environment, after sourcing the calling shell's snapshot (its functions and aliases). No process of the job shows the command. Where its folder cannot be made, as in a sandbox, it runs the command directly.
- A follower ends output that lacks a final newline with one before its end line.

## 0.41.4 (2026-12-10)

- A cca job's follower and supervisor no longer rename themselves. On macOS a renamed process showed its environment, a session token among it, in its command line, which every user of the machine can read. The restart now knows a follower by its script, `libexec/cca-job`, as the program an interpreter runs.

## 0.41.3 (2026-12-10)

- The restart's program check (0.40.3) judges only the processes of the Bash tool's shells. It judged everything under Claude Code, which keeps git helpers running for the whole session, so any session with a background shell would never have restarted after compaction. Finding no tool shell at all is taken as working.

## 0.41.2 (2026-12-10)

- A job followed by two shells at once (a `cca job attach` while the first follower still runs) no longer leaves one of them looping forever. Only the latest follower removes the job's folder at the end, and a follower that finds the folder gone exits.

## 0.41.1 (2026-12-10)

- A cca job keeps no second copy of its output. Its folder is removed once a follower has printed its end (the output is then in the session's task output), when it is stopped because its follower was stopped, and a week after an end nobody followed.

## 0.41.0 (2026-12-10)

- `cca job run '<command>'` runs long work outside the Claude Code process, under a supervisor of its own. Run it as a background Bash call: the shell Claude Code tracks only follows the work, printing its output and exiting with its status. A restart after compaction or a move to another account now ends that shell at once, however recently it wrote, and leaves the work running. The reopened conversation is told the job's id and to follow it again with `cca job attach <id>`. Stopping the shell in the session still stops the work, as the supervisor stops a job whose follower is gone unless the plugin kept it first. `cca job stop <id>` and `cca job list` manage jobs by hand.

## 0.40.3 (2026-12-10)

- A restart after compaction ends a background shell only when every process under the session is a program that only waits: a shell, sleep, tail, grep, cat, caffeinate or ps. Before, a quiet output file and an idle CPU were enough, so on 10 Dec 2026 a restart ended `make ci > ci.log`, whose tests ran on a remote box over ssh for half an hour while the Mac looked idle. A dev server, a make, an ssh or any other program now holds the restart until it ends.

## 0.40.2 (2026-12-09)

- A switch's stops before the exit now happen only in a terminal, where `/exit` would ask about running work. A stream session is ended by signals, which ask no one, so its work is no longer stopped first. Before, a stream switch that could not end the process left the session running with its background work already killed, while the log said it ran on as it was.
- A switch nothing forced stops only what it names. Work that starts while the switch is being prepared now holds the switch again, instead of being stopped without a word to the reopened conversation.
- The follow-up names every watch the switch ended, an artifact's watch among them, since whether Claude Code arms a watch stopped through TaskStop again on resume is not promised.
- The stops run all at once, so a message sent during a switch is less likely to start a turn that `/exit` cuts. A stop that fails with no reason is logged with one, and a stopped task no longer counts as running.

## 0.40.1 (2026-12-09)

- A switch, or a restart after compaction, no longer stops at a question in a terminal. Before ending the process, the plugin stops each task the switch ends (watches, the waiting shells a restart ends, and all work on a forced switch) through Claude Code's TaskStop tool, so `/exit` finds nothing running and asks nothing. Before, `/exit` asked whether to stop the running work and waited: a restart sat at that question for three and a half hours until `/exit` was typed. A task that cannot be stopped is logged by name, and the switch goes on.

## 0.40.0 (2026-12-09)

- A session moved or reopened on another account no longer waits at a startup dialog that account never showed. Claude in Chrome's onboarding held a session reopened after a move for nine minutes until Enter was pressed. cca-sync now gives the starting account every startup dialog answered on any account (`hasCompletedOnboarding`, `hasCompletedClaudeInChromeOnboarding`, `managedSettingsNoticeSeenOrg` and the others in `ANSWERED`), as it gives folder trust: only added, and an account's own answer is never replaced. `CCA_TRUST_SYNC=off` stops it with trust.

## 0.39.1 (2026-12-09)

- No restart for a compaction that already happened. 0.39.0 upgraded a session's transcript record from the file's end alone and wrote that it held no compaction, so the next prune rewrite, or a row Claude Code removed, made the old compaction look new and restarted the session for nothing. A record now notes the last compaction only when it knows it (`''` for none); the null 0.39.0 wrote counts as unknown. A compaction written past the last look counts at once, also with a record from before 0.39.0.
- The CPU sample behind an idle background shell no longer copies a list per process.

## 0.39.0 (2026-12-08)

- The restart after a compaction now happens where an organization's plugin hides `session.compact` from cca, as `cc-plugin-sec-default` does: 0.38 never restarted such a session. The turn's transcript prune now tells of a compaction, by the last compact boundary it saw in each transcript.
- A watch, or a background shell that only waits (no output for ten minutes and no CPU use, such as a dev server or a `tail -f`), no longer holds the restart. It is ended, and the reopened conversation is asked to start it again. A shell that writes or uses CPU, or one whose output file is not known, still holds it, as do subagents and workflows.
- Scheduled prompts no longer hold it: Claude Code sets them again when the conversation is resumed.
- A restart is never queued behind work that started while it was judged: it is dropped at that turn's end and judged again.
- `CCA_COMPACT_RESTART=off` turns it off, in place of `CCA_REFRESH=off`, a setting 0.15.0 removed that an old shell profile may still set.

## 0.38.1 (2026-12-08)

- An automatic compaction restarts the session only once its turn has ended. One that ran as a prompt was sent, before the plugin counted the turn, could restart the session at once and drop that prompt; only `/compact` between turns acts at once now.
- A restart held back by background work checks the session's own state before it starts any process, since every turn's end asks again.
- A restart note over two minutes old is dropped: a later open of the conversation, after a restart whose exit failed, no longer puts back an old draft or says it restarted.

## 0.38.0 (2026-12-08)

- A session restarts in place after each compaction, to give back the memory Claude Code holds until its process exits: measured on this machine, sessions a day old held 380 to 670 MB, fresh or resumed ones 130 to 170 MB. A resumed conversation starts from its last compaction, so the reopened session works from exactly what the live one had. It waits for the turn to end and never restarts while background work, a watch or a scheduled prompt (`/loop`, CronCreate) would be lost; a draft in the prompt box is put back, and one line says what the restart freed. Sessions cca did not start and `-p` runs are left alone. `CCA_REFRESH=off` stops it.

## 0.37.0 (2026-12-08)

- A video plays in a player pane of its own instead of its row. In a terminal that is not fullscreen, a row is printed into scrollback once Claude moves on, and a video pressed there could not be shown: each frame was refused, and before 0.36.1 every refusal was logged, twelve lines a second, until the session ended. The pane fits the video to its width, has a stop button, closes when the video ends, and closing it stops the video.
- A video the player cannot show stops after two seconds of refused frames, and says why in the debug log alone; a resize's few refusals no longer stop it.
- Log lines no longer read `cc-accounts: cc-accounts:`: Claude Code leads each plugin's line with its name, so the plugin no longer writes it again. What the model reads (a refused tool call, a wake message, an artifact note) keeps its `cc-accounts:`.

## 0.36.2 (2026-12-08)

- A video's first frame keeps its shape within 640 pixels a side; a portrait video's came out 640 wide and over 1100 tall.
- Two files whose paths differ only in `/` against `_` (`/a/b.jpg`, `/a_b.jpg`) no longer share one copy, so one no longer shows the other's picture: a copy's name now starts with a hash of the whole path.
- A playing video no longer logs a failed frame while ffmpeg has not yet written its first one.
- A sent file that has since been removed draws only its tool row, not an error line.
- A file sent by a relative path is found by the path the send resolved, even after the session moved to another folder.
- A file sent twice in one message is drawn once.
- A length the file does not give reads `?`, not `NaN:NaN`.
- Ogg and Opus sounds, which afplay cannot read, play through ffmpeg.
- The pictures of one row are prepared side by side, so a first draw waits for the slowest file, not all of them in turn.
- The plugin type-checks clean: `saved.ts` restored a queued switch without its `from` and `stop` fields, and four tests built engine values short of their type.

## 0.36.1 (2026-12-08)

- A video's frame timer stops when the video ends or is stopped. It ran on, about twelve times a second, until the session closed.
- A video stopped while a frame was being swapped in no longer shows that frame in place of its first one.
- The same file sent in two messages plays in the row you pressed alone, and its other row stays at play.
- A player that fails on its own (a sound afplay cannot read, a video ffmpeg cannot play) says why in the transcript.
- Copies of pictures and videos go to your user temporary folder, where macOS deletes a file unused for three days; the cache folder kept them.
- The memo of prepared files starts over past 256 entries, so a picture rewritten many times in one session cannot grow it without end.

## 0.36.0 (2026-12-08)

- Videos and sounds Claude sends you play in the transcript on macOS. A video shows its first frame under the tool's row with a play button; pressed, it plays in place at 12 frames a second with its sound, in Ghostty and kitty. A sound gets a play button and plays through afplay. One plays at a time, and a second press stops it. Nothing runs until you press play; a playing video is one ffmpeg process of about 65 MB with two decode threads. Videos need ffmpeg (`brew install ffmpeg`).

## 0.35.0 (2026-12-08)

- On macOS, the pictures Claude reads (`Read`) or sends you (`SendUserFile`) are drawn in the transcript under the tool's row, as real pixels in Ghostty and kitty and as their path elsewhere. JPEG, HEIC, WebP and other formats are turned into a PNG copy in your user cache folder, at most 1600 pixels a side; each picture keeps its shape within 80 columns by 28 rows.

## 0.34.0 (2026-12-08)

- Everything of yours that Claude Code reads from its config folder is shared by every account, as it is with one account: user rules (`rules`), output styles, themes, saved workflows, `loop.md` and your own skills join `settings.json`, `CLAUDE.md`, `agents`, `commands` and `keybindings.json`. A user rule, style or skill made on one account was missing on the others, and a session lost it when it moved.
- cca checks the links at every start, not only at `cca add`, so a name added to the list later reaches every account. A shared folder nobody has yet is made in `~/.claude` first: `agents`, `commands` and the rest were never linked when `~/.claude` lacked them at `cca add`, so the first agent or command made on another account stayed there. An item only one account holds, such as a `keybindings.json` that `/keybindings` wrote there, becomes the shared copy. One that two accounts hold is left as it is and reported, to merge by hand.
- Each skill folder of `~/.claude/skills` is linked into every account's skills folder; each account keeps its own claude.ai skills in `synced/`.
- A conversation's task list and its agent team (`tasks`, `teams`) are shared like its todos, so a move or a teammate on another account finds them.
- `share.conf` now adds to the defaults, and `-<name>` stops sharing one. A share.conf that lists the old defaults keeps working.

## 0.33.4 (2026-12-08)

- A session that uses an output style keeps its effort across a move and a reopen. Its main-loop requests are recorded as `repl_main_thread:outputStyle:<style>`, which the effort reader passed over, so `/effort` was lost each time.
- A move in VS Code reopens on the account it names, as a terminal's does. cca-stream left the choice to cca, which sent a conversation away from an account whose stale reading said spent.
- Every subagent's spend is counted. Turn ends that came together updated the session's spend record at once and kept one; updates of a file now take turns, and so do parallel artifact notes.
- A parked session moving to another account is still woken. Another session's waker took it for ended while it relaunched and removed its record; a record now stays until the session runs again, and cca removes ones older than 180 days.
- cca checks that `cca-keep-args` succeeded. A failure looked like no args, and the run started with none; an unreadable record is now reported and the run keeps its own args.
- A probe of a full account is a bare run: no sync, no MCP servers, no prune, no conversation recorded, and its timeout ends Claude Code itself.
- `cca use` writes the default account atomically, so no session reads it empty.

## 0.33.3 (2026-12-08)

- A move from a terminal that an older cca started now really reopens on the new account. 0.33.2 gave the conversation away from the plugin before the session exited, but a session writes an owner row with its own account as it exits, and that one row brought Claude Code's change-login-or-copy prompt back. The plugin now names the hand-over in the file it leaves beside the switch request, and `cca-keep-args`, which every cca runs from disk after the session has exited, does it. A move that is withdrawn gives nothing away, and a move no longer waits on the transcript lock.

## 0.33.2 (2026-12-08)

- A move asked from a terminal session that an older cca started also goes on on the new account. A running `cca` keeps the code it started with, so one started before 0.33.0 still resumed the conversation unchanged and Claude Code asked to change login or copy it. The plugin, which every session reloads, now gives the conversation to the target account itself just before the session exits for a move.

## 0.33.1 (2026-12-08)

- A conversation is given only to another account of the organization it started in. 0.33.0 also rewrote the organization, so a conversation could leave an organization whose policy keeps its conversations inside it. A move between organizations now stops at Claude Code's own prompt, as it did before 0.33.0.

## 0.33.0 (2026-12-08)

- A conversation moved to another account goes on there. Claude Code 2.1.337 records the account a conversation started on, and a terminal or editor session resumed on another account stopped at "This session belongs to another account", asking to change login or copy the conversation, so every `/account` switch and every automatic move ended at that prompt. cca now gives the conversation to the account it starts on before it resumes it (`plugin/hooks/own.py`). It rewrites only those rows, under the prune's lock, and the conversation keeps its id.
- New folders get trust and MCP settings synced again on Claude Code 2.1.339, which holds its code compiled with no default project entry to read. cca uses the entry read from an earlier Claude Code instead of warning at every start.
- cca runs `~/.claude-shared/mcp-start`, when it is executable, before a session loads the shared MCP file, so servers the file names by URL can be started on demand and shared by every session. A failure is reported and the session still starts.

## 0.32.0 (2026-12-05)

- A pruned conversation keeps the stretch between its last two compactions, and drops only what came before the compaction before last. The summary Claude Code writes when it compacts tells the session to read the transcript for exact code, errors and output, and the prune deleted that stretch as soon as the summary was written, so the pointer led nowhere. A conversation compacted once now keeps its whole history; images and the request log are pruned as before, and the request log is still cut at the last compaction. Rewinding now reaches back to the compaction before last. Transcripts pruned before this cannot get their rows back.

## 0.31.0 (2026-12-03)

- `cca usage` and `/account usage` both show the share of each window already used, with the columns named `5-hour used` and `week used` and a line saying 0% is untouched and 100% is out until the window resets. `/account usage` showed the share free while `cca usage` and the status line showed the share used, so the same figure read both ways.

## 0.30.0 (2026-12-02)

- An account where a run failed after its last usage reading counts as spent: the plugin's `blocked/<account>/` records cover the limits the readings do not show, such as a per-model weekly cap or a lost login. A resumed conversation no longer goes back to it while another account can be chosen.
- A resume off a spent account no longer lands on another spent one. When the plugin's choice is stale (cca falls back to the default after an hour) or is itself spent, the resume takes the first account in the table that is not spent and not kept spare, else a spare one. With every account spent, it stays where it was.
- `CCA_REMEMBER=off` stops cca adding a conversation's last model and effort to a resumed run, for a program that sets them itself. Without it, leaving them out could never mean Claude Code's own setting.

## 0.29.0 (2026-12-02)

- A resumed conversation whose account is spent starts where new sessions start. Until now `--resume` always went back to the account the conversation last ran on, so a print run there (a script, or the WhatsApp gateway's runner) failed at once, and nothing moved it, since the plugin moves only sessions that stay open. An account counts as spent when its last reading has its five-hour window or its week at 100% and that window has not reset since. With no other account to go to, the resume stays where it was.
- `cca which [claude options]` prints the account `cca run` with those options would start on, and starts nothing. A program that runs Claude Code through cca uses it to tell whether a run that failed would go to another account if tried again.

## 0.28.0 (2026-12-02)

- `cca usage` shows every account's last five-hour and weekly use in a terminal: the figure now (a window that has reset since its reading shows as empty), when each window resets, how old the reading is, which accounts are spare, and where new sessions start. Inside Claude Code, `/account usage` still shows the fuller report.
- A spare default no longer takes new sessions when the plugin's choice is over an hour old. cca falls back to the default when no turn has ended for an hour, so overnight a new session started on the default even when it was kept spare. It now starts on the plugin's last choice, or on the first account in the table that is not spare. `cca` says when the default is kept spare.

## 0.27.0 (2026-12-01)

- An account can be kept spare, for one you want used less. `/account spare levoro` makes levoro the last resort: no session starts or moves there while another account has room, a week resetting there first no longer draws sessions to it, and a session on it moves to another account at the end of a turn once one has room below the take line. `/account spare levoro 50` adds a cap: once levoro's week reaches 50%, sessions on it leave for any account with room, and no session moves or starts there, even when every other account is full. A spare default gives way too, so new sessions start elsewhere. The cap also bounds what the account supplies to project budgets and what `/account usage` counts as free before moves. `/account spare` lists the spare accounts, and `/account spare levoro off` uses levoro as usual again. The settings are kept in `spare.json`.

## 0.26.0 (2026-11-24)

- An account whose limit was reset is found without anyone telling cc-accounts. A reading comes only from a session running on its account, so an account every session had left kept its last one until the reset that reading named. When its limits were reset sooner from the account itself, it still read "week 100%", and every session stayed on spent accounts until one was moved there by hand. A session that must leave its account and finds no room now asks each account that reads full: one short request on it through cca. Claude Code refuses the request on a spent account before any model runs, so asking a full account costs nothing, and the reply renews the account's reading either way. An account is asked at most once in ten minutes, by whichever session gets there first.
- A session its account stopped goes on by itself. With no account to move to, a stopped session used to stay idle until someone wrote to it. It now checks every five minutes: its own account is asked too, and once its window has room again the session is told to carry on where it is; once another account has room it moves there and carries on. A turn anyone starts ends the wait, and a print run never waits.

## 0.25.0 (2026-11-22)

- A switch no longer waits for a watch. A Monitor, and the live watch Claude Code keeps on a published artifact, only wait for something else and never end by themselves, so a move queued behind one never happened: a session sat on a filling account behind three artifact watches until they were stopped by hand. `/account` and the balancer now wait only for work that would be lost (a turn, a subagent, a background command, a workflow) and end the watches when they move. The reply says how many watches end, the reopened conversation is told which Monitors to start again, and Claude Code arms an artifact's watch again itself. `/account sessions`, the dashboard and `/account close` no longer count a watch as background work.

## 0.24.0 (2026-11-19)

- A reopened conversation starts on the model and effort it last ran on. A model picked in a session lasts only as long as its process, and the VS Code panel's own pick is one setting that every session shares, so after an editor restart every reopened session came back on the same model, whatever it had been running. The plugin now records each conversation's model and effort at the end of every turn, and cca starts a resumed conversation with them, in a terminal and in the panel. A `--model` or `--effort` on the command line wins, and a new conversation starts on Claude Code's own setting.

## 0.23.0 (2026-11-19)

Three changes that stop the balancer spending usage on moves. A move makes the new account read the whole conversation uncached, so each one avoided is usage kept.

- A session no longer moves to the account whose week resets first when that account's room will be used anyway. The room left before the reset is set against what the accounts have been spending over the last three days; when that spend is at least twice the room, the session stays. Over three weeks on one machine every account ended its week 93 to 100% used, so most of those moves saved nothing.
- A model's weekly limit is remembered for the week. No reading shows a per-model cap, so sessions tried the account again every hour, and each try cost two moves and a failed turn. The first limit still waits an hour; met again within a day, it keeps that model off the account until the account's week resets. cca keeps failure records a week, not a day.
- A working session counts by what it spends. Each used to count 10 points of its account's five-hour window. Now its spend over today and yesterday is set against the average of the working sessions, between a quarter and four times, so a session that runs sub-agents all day takes the room it will use and light sessions share an account.

## 0.22.1 (2026-11-19)

- A Claude Code subcommand typed in a terminal runs as typed. cca put `--mcp-config` in front of everything it ran, and `claude plugin test` refuses any option before `plugin`. A run whose first word `claude --help` lists as a command now gets no session option and no sync; a prompt, an option or nothing still starts a session.

## 0.22.0 (2026-11-19)

- `cca token <name>` runs an account on a long-lived token from `claude setup-token`, for work nobody watches: a `/login` ends after a while and cannot renew itself. The token is pasted unseen, kept in the macOS Keychain (elsewhere a file only its owner can read), and given to Claude Code whenever that account runs; `cca` marks the account, and `cca token <name> --remove` goes back to `/login`. Claude Code allows such a token model requests only (no Artifacts, Remote Control, claude.ai connectors or Chrome tools), and `cca token` says so.
- An account that signed in again takes sessions again. A lost login kept every session off the account for a day, and nothing ended that when the person signed in: on 2026-11-19 four accounts with room were closed to every session and `/account` counted no account free. A refusal now stops counting once the account has answered since.

## 0.21.1 (2026-11-18)

- The words about an artifact left on another account name the share that covers every account at once: its owner gives the whole organization edit access from Share. Checked 2026-11-18: an artifact published on cto and shared that way read as "writer" from levoro.

## 0.21.0 (2026-11-18)

- A conversation knows which artifacts it left on another account. An artifact belongs to the claude.ai account that published it, another account reaches it only after its owner shares it from the page's Share control, and Claude Code has no call that shares or moves one. So after a move a session could not read, watch or republish what it had published, and was told to start those watches again (2026-11-18: both of a session's artifacts answered "no such artifact for this account" after a move from cto to levoro). The plugin now notes each publish (link, source file, account) in `~/.claude-shared/accounts/artifacts/<conversation id>.json`. The message a move reopens with names the artifacts the new account does not own and what keeps each one: its owner adds the new account as an editor from Share, once, and the link is kept; otherwise the source file is published as a new artifact. Their watches are no longer listed as work to start again, and an Artifact call on one of them carries the same words after its result. cca cannot share an artifact itself.
- A conversation that used the Claude in Chrome tools is told, in the message a move reopens with, that the extension is tied to one account: the tools work only through a Chrome profile whose extension is signed in to the new account, and it should list the connected browsers and pick one, or say which account's browser is needed. Nothing in Claude Code lets one extension serve two accounts.

## 0.20.0 (2026-11-18)

- `/account dashboard` opens a pane with every account (a bar for each window, its reset, a Switch button) and every running session (where it runs, idle time, background work, memory, a Close button), a button that closes the sessions idle for over a day that run nothing, and Refresh. A Close that would stop work asks for a second press. Each button runs the `/account` command a person would type and shows its answer in the pane; the pane is read again after a press and once what the press started has settled. On a Claude Code without the `Progress` element the bars are drawn in text. Where the window shows no panes the command says what to type instead.

## 0.19.0 (2026-11-18)

- `/account close <session name or id>` ends another session's process, and `/account close stale` every session idle for over a day that runs nothing, to free their memory. A session is named by its tab's name, the start of it, or the start of its id; a name several sessions share closes none. One that is working, or whose last turn's end listed background work, is closed only with `now`. The process is ended as a move ends one (SIGINT, again, then SIGTERM), the helpers it leaves running are ended after it, and a line says what was closed and about how much memory was freed, or that a session runs on. The conversation stays. The session the command is typed in is never closed.

## 0.18.0 (2026-11-18)

- `/account sessions` lists every session running on the machine with how long it has been idle, the background work its last turn's end listed, how long its process has been up, its memory, and the number and memory of the processes under it (tool servers, shells and what they started). Longest idle first; sessions idle for over a day are marked and their memory added up. On 2026-11-18 thirteen sessions held 3.6 GB themselves and 3.8 GB in 59 helper processes, and nothing showed which were worth closing. cca closes none itself. Measured the same day: restarting a session frees little (sessions restarted hours earlier held as much as ones up for days), and Claude Code gives a plugin no way to disconnect a session's tool servers, so neither is done.
- The status line shows how full the session's context window is, `account work · 5h 42%, week 10% · context 62%`, from the first response of a window on, and follows it as it moves.

## 0.17.1 (2026-11-18)

- A session prunes its own transcript after it compacts on managed and Team accounts too. The plugin learned of a compaction from its `session.compact` hook, and Claude Code's built-in `sec-default` plugin, seated for those accounts, sends that event past every plugin a person installed ("its session.compact hook was skipped"). So a long-running session kept everything from before its last compaction until some session next started: on 2026-11-18 a transcript two compactions old held 5.8 MB of such rows out of 19.5 MB. The plugin no longer hooks the event. At every main turn's end it runs `prune.py --session <id> --since prune-tails.json`, which reads only the rows written since its last look and prunes when a compact boundary is among them, or when the file was replaced or cut since. One look runs at a time per session.

## 0.17.0 (2026-11-18)

- A move keeps the session's model and effort. The new process started on Claude Code's configured model and effort, so a model picked with `/model` and an effort set with `/effort` for the session alone were lost at every move. In VS Code the panel's own model pick, which cca-stream replayed, could be older than the model the session ran on (2026-11-14: a session on Fable 5.2 came back on Opus 5.5). The plugin now writes the session's model and the effort of its last request beside the switch request, and cca and cca-stream start the new process with them in place of the first run's `--model` and `--effort`.
- cca-stream replays the settings the VS Code panel set for the session alone (`apply_flag_settings`, such as focus view or a session-only effort), which a move used to drop.

## 0.16.0 (2026-11-18)

- A move the balancer queued behind background work is decided again at each turn end. It used to wait for as long as the work ran and then go regardless, though the readings that called for it had changed: on 2026-11-17 a session queued to spend cto's week before its reset would still have moved after the reset. Now the move keeps waiting while it is still called for, goes to another account if that one fits better, and is dropped when nothing calls for it, with the conversation recorded back on its account. The session counts on the account it runs on while it decides, not on the target already recorded for it. A switch a person asked for with `/account` is never changed this way.
- Remote Control keeps working after a move in VS Code. A bridge belongs to the account of the process that opened it, and the new process ran none while the panel still showed Remote Control as connected, so the session could not be reached from claude.ai or the phone. cca-stream now turns Remote Control on in the new process, on the account it moved to, and passes the new bridge's state to the panel under the epoch the panel knows. A process that cannot turn it on makes the panel show it off. The panel's link still points at the old session until Remote Control is turned off and on there or the tab is reopened; the new session is in claude.ai's list for the new account.

## 0.15.0 (2026-11-16)

- A move in VS Code keeps the tab connected. 0.14.0 ended the tab's process after a move so the panel would start the conversation again and show the new account, but the panel shows a conversation whose process ended as stopped until the next message: sessions looked idle or disconnected right after finishing a turn. A move that had work to carry on ended its process at the first turn end with no background work, which could come hours later on the account the session had worked on since (2026-11-16: moved at 01:50, ended at 07:09). Every move now reopens the conversation in place and the process runs on. The status line names the account; the panel's header shows the account the tab was opened on until the tab is reopened, since the extension reads it only from the process it started. `CCA_REFRESH` is gone, and the Stop hook no longer counts scheduled wakeups.
- A desktop session counts on the account the app signed it in to when `~/.claude`'s login record names the app's login too. Claude Code writes the login it runs on into its config dir's record, so desktop sessions leave the app's login in `~/.claude.json`, and the account kept in `~/.claude` then matched the app's login as well; the first in the table won. Desktop sessions saved the app account's readings under that account, whose week was full, so the balancer kept moving VS Code sessions onto it and straight back (one conversation moved eight times in 70 minutes on 2026-11-15). A session's own login record now names its account only when no other account holds the same login.

## 0.14.0 (2026-11-15)

- After a move, the VS Code panel shows the new account. The extension reads the account, plan, models, commands and Remote Control state from a process it starts itself, and a process cca-stream relaunched behind its back got none of that: the panel kept the old account's details, and showed Remote Control as connected while the new process ran none. Now, when a move leaves nothing to carry on (no follow-up, no background work, no scheduled wakeup, not parked, nothing in flight), the tab's process ends quietly and the panel starts the conversation at the next message on the new account, with its whole startup. A move with work to carry on reopens at once as before, and ends the same way once that turn is done. `CCA_REFRESH=off` keeps every move a reopen in place. The Stop hook now records how many wakeups a session holds.
- A hot reload of the plugin keeps a queued switch and the background work it waits for. Every update reloads the plugin in running sessions, which started their switching state afresh: a queued switch was lost and the conversation recorded back on the old account, and the next `/account` switched at once and stopped background shells. A refused session's minute check, which the reload cancelled, starts again.
- Moves count the moving session's own weight, so a weighted session, or any session moving onto a Pro plan, no longer arrives at a window it fills and is sent straight back at every turn's end. A session with no reading of its own yet goes by its account's saved one instead of taking every week for sooner. A window resetting within minutes keeps a session only when every full window does.
- Pruning leaves a transcript that Claude Code rewrote meanwhile as it is. Claude Code's own compaction renames a new file over a transcript, and removing a row truncates it in place; a prune running then lost the rows written to the new file, brought back a removed row and garbled the next, or left an empty transcript. A row nested past Python's recursion limit stopped every later prune; that transcript is now reported once. A kept request keeps the request it builds on. An active transcript is passed by while unchanged until it turns idle, instead of being read whole at every session start, a linked project folder is pruned once, and a reload prunes nothing.
- Budgets: another session's late reading of last week no longer counts as this week's rise, which made points look larger and parked projects within budget. A folder key with a trailing slash matches its folder. `/account budget` and `/account priority` take a quoted folder, as the README writes it. A session's spend is kept by the folder it was spent in, so a session that moves no longer takes the day's spend to its new project. A session on a login cca does not hold is neither counted nor parked. A session-list entry read mid-write no longer drops a parked session's record. A sliver of room wakes one parked session of a project at a time. `cca spend` files a `//` folder under its folder and starts a damaged record again instead of failing every call that day.
- cca-stream reads a large panel line in linear time (a 50 MB pasted image took 9 s), drops a queued message the panel cancelled, replays a setting held during a switch once, and reads a new child's output before writing to it. A claude cca starts from a desktop session no longer runs as a desktop session. cca-sync writes a `.claude.json` holding a lone surrogate escape instead of failing on it every start.
- Desktop sessions: `/account` there records nothing, the status line's cannot-move note outlives later readings, and a session that recovers is told again when its window next fills.
- Spend and calibration move to `spend.ts`, the `/account` command to `command.ts`, and the transcript row model to `transcript_rows.py`.

## 0.13.1 (2026-11-15)

- A Claude desktop session counts on the account the app signed it in to. The desktop app starts Claude Code itself and hands it its own login, naming the account in `CLAUDE_CODE_ACCOUNT_UUID`, while the config dir stays `~/.claude`. The plugin named the account by the config dir, so on 2026-11-15 every desktop session saved another account's 100% five-hour reading under `~/.claude`'s, and the sessions in VS Code kept off an account they could have used. The plugin now matches the host's account id against each account's login record; a login no account holds saves no reading.
- A session nothing can move says so. The balancer passed over a session cca did not start without a word, so a desktop session sat at its limit with no hint of the accounts that had room. It now stays and says once per full window why it cannot move, which account has room, and how to go on there: in VS Code with `/account`, or with `cca <account> --resume <id>`. `/account` in the desktop app says the same instead of promising the conversation opens on the other account.
- A claude started from a desktop session runs on the account cca picks. Such a session leaves the app's login token in the environment of the commands it runs, and Claude Code uses that token over the account's own login; cca now drops the host's login variables when it starts Claude Code on an account.

## 0.13.0 (2026-11-15)

- A parked session goes on by itself once its project is within its allowance again. A refused session went idle, told to stop, and nothing started it again: it stayed parked after the allowance caught up, the day turned, or a budget was raised, until a person wrote to it. Now a session whose tool call was refused leaves a record in `parked/`, checks every minute, and is told to carry on when its project may spend again; every other session's turn end and `/account budget` or `priority` wake it too, at once for a change made with `/account`, and reach a session whose plugin was reloaded. A session is woken once, whoever notices first. The parked message tells the model it will be told when it may go on.

## 0.12.2 (2026-11-15)

- The copy a tool's result keeps of an image goes with the image. A Read of an image stores it twice, in the message and again in `toolUseResult.file.base64`, which the API never sees; the prune replaced the first and left the second, 273 MB in 1,029 rows after 0.12.1's sweep. Once a row shows none of its images, its copy loses them too (a Read result's `base64` emptied, as Claude Code's own slim mode writes it), and a copy no longer counts among the newest five, which a tool result's own image blocks had made fewer.
- A transcript looked at while still active is looked at again. The state recorded every transcript it saw, so one seen within its hour of activity and never changed after kept its request log for good; it now records a transcript only once it was idle when looked at.
- A prune stopped by SIGTERM, as a reload of the plugin stops it, goes to the debug log instead of being reported as a failure, and the state file's temporary copy is removed if writing it fails.

## 0.12.1 (2026-11-15)

- A conversation is idle by its newest row's own time, not by the file's. 0.12.0 judged idleness by the file's mtime, and the first sweep had just rewritten 203 files, so 1.2 GB of request log in conversations idle for days counted as active and stayed. An idle conversation is also rewritten for a saving of 64 KB, not 1 MB: it is rewritten once and the state then passes it by, and the 1 MB floor had left 300 files and 117 MB alone. The 1 MB floor still holds for a conversation active within the hour.

## 0.12.0 (2026-11-15)

- Pruning reaches every conversation that needs it. After 0.11.0's first sweep took 30 GB to 3.5 GB, 1.7 GB of what was left was the request log, and most of it in subagents' files, which never compact: a copy of each request, kept so Claude Code can resend it byte for byte while the prompt cache lasts, which its loader ignores when it rebuilds a conversation. A transcript idle for an hour, the cache's life, now loses its whole request log; one active within the hour still loses only what no request since its last compaction builds on. A message a fork started from (its `fork-context-ref`) is kept with its parents, since Claude Code reads it back to rebuild the fork. The sweep looks at transcripts from 1 MB, the least that can save the 1 MB a rewrite needs, instead of 10 MB, which had left 78 files and 189 MB alone. The state file records the rules' version, so a change of rules looks at every transcript again.

## 0.11.0 (2026-11-15)

- Conversations are pruned to their last compaction and their newest images. Claude Code resumes a compacted conversation from its last compaction but keeps everything before it in the file, and screenshots pile up in conversations and in subagents' files. On 2026-11-15 they came to 30 GB on one machine, one conversation to 2.3 GB and one subagent's file to 495 MB, nearly all images, and the editor and desktop app read a conversation's file whole to open it. Each session now prunes, at its start, every conversation file of 10 MB or more that changed since the last look, and its own (subagents' files included) once a turn in which it compacted ends. The conversation before the last compaction goes, but for the messages the compaction kept, and so do the request log's rows that no request since builds on; every image but the newest five in a file becomes a line saying it was removed. On the largest files this took 977 MB to 127 MB and 27 MB to 2 MB, and a pruned conversation resumed with the same summary and last message as the original. The prune runs beside the session, one at a time on the machine, replaces a file atomically and carries over rows written meanwhile. `CCA_PRUNE=off` stops it. Rewinding past the last compaction is no longer possible once it has run.

## 0.10.0 (2026-11-15)

- An update to the plugin reaches running sessions by itself. Claude Code reloads a plugin whose folder changes only where it watches the folder, and a headless session, which is how the desktop app and SDK clients run it, does not watch by default. On 2026-11-15 a desktop session kept running 0.9.0's code after 0.9.1 was installed, and was parked by the bug 0.9.1 fixed until `/reload-plugins`. `cca init` now sets `CLAUDE_CODE_PLUGIN_DIR_WATCH=1` beside `CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json`, and `install.sh` adds it on an update where the plugin is loaded and it is not set; a value the person set is kept, and `cca uninstall` removes only the `1` it set. Then a session loads a changed plugin once its turn ends. A session started before the setting reads it at its next start.

## 0.9.1 (2026-11-15)

- A session counts in, and is parked by, the folder it works in, not the one it started in. The Claude desktop app starts a session in a standby folder under `~/.claude/spares` and then moves it to the folder the person picked, but the plugin kept `session.start`'s folder for the session's life. Each desktop session was then a project of its own with no budget, so its spend fell outside its real project's budget, and once the budgets set took the whole supply it was parked after its first turn. On 2026-11-15 a session working in a budgeted project with room was parked as `spare-pxm3AD`. The plugin now reads `$.session.root()`, which follows the move, wherever it needs the session's folder: its spend record, parking, its weight, and `/account budget` or `priority` with no folder named.

## 0.9.0 (2026-11-15)

- Sessions opened in the Claude desktop app without a folder get an allowance. Each starts in a scratch folder of its own under `~/Library/Application Support/Claude/scratch-workspaces`, so each was a project with no budget, sharing what the budgets leave. Once the budgets set add up to more than the accounts supply, that share is nothing, and on 2026-11-14 such a session was parked from its first turn. Now, while any budget is set, all of them count as one project, that folder, with a default budget of 5 points a day. `/account budget <points> "~/Library/Application Support/Claude/scratch-workspaces"` changes it, and 0 brings the default back. The budgets table marks the row "default for sessions with no folder". With no budget set, nothing is parked, as before.

## 0.8.2 (2026-11-10)

- A move waiting for a session's background work goes at once when the account then stops a turn. The balancer skipped every turn's end while a switch was pending, so a planned move queued behind background work never became a forced one. On 2026-11-10 a session holding gate waits queued a move off an account, then hit that account's weekly limit, and every message it received ended on the limit while the status line read "moving". Now a stopped turn forces the pending switch to the account it was waiting for, stopping the work and naming it in the follow-up, whether the balancer or the person asked for it. A turn that ends on an error not of the account leaves the move waiting.

## 0.8.1 (2026-11-10)

- Sessions spread before an account's five-hour window stops them. 0.8.0 sent every move and new session to the account whose week resets first while its five-hour window was below the take line, however many sessions already worked on it, and counted idle sessions as load. On 2026-11-10 about twenty sessions ran on one account; its five-hour window went from 70% to 100% within single long turns, and since the balancer runs only at a turn's end, sessions such as a project's QC and a studio's director learned of the limit when it stopped their turn, with another account fresh from its reset beside it. Now an account has room only while its five-hour use plus 10 points per unit of working load stays below the bar, and an account with room comes before the week that resets first; an unmeasured account has no room known and stays a last resort. A session moves, planned, when its own account's use plus that count reaches 90%, to an account with room. A session idle for 30 minutes or more by its registry status counts as no load, and nothing makes room for an idle heavier session.

## 0.8.0 (2026-11-09)

- Room is spent before the week that holds it resets. A week's unused room is lost at its reset, but sessions went to the account with the most five-hour room and new sessions started on the default, so on 2026-11-09 new sessions started on an account fresh from its reset while another's week, resetting two days later, still had a quarter of its room. Now a move, planned or after a stopped turn, takes the account with room whose week resets first; among weeks resetting at the same moment it takes the one with the most five-hour room, counting the load already on it, as before. New sessions start on the account a move would pick, the default winning among weeks that reset together and when no reset is known. With nothing pressing on its account, a session also moves at a turn's end to an account whose week resets at least six hours before its own and has room below the take line; an account with no known reset never draws such a move. `cca` and `/account` mark a default new sessions pass over as "passed over", since it may have room and still wait for an earlier week.

## 0.7.1 (2026-11-09)

- A client's calls on an account that no session measured that day stay out of calibration. Only Claude Code sessions report an account's readings, so an account only an LLM bridge uses has no calibration record, and its tokens made every point look larger and every project's spend read low. On 2026-11-09 a project's recall run moved onto such an account. Its calls still count in their project's budget. A client record without the account it called is no longer read.

## 0.7.0 (2026-11-08)

- `cca spend` counts a call that a client outside Claude Code made, such as an LLM bridge signed in to one of the accounts: `cca spend <model> <input> <output> <cache_read> <cache_write> --project <folder> --account <name or email>`. The call's tokens count in the project's budget and in calibration like a session's turns. Asked for on 2026-11-08, when a project's chat moved onto a bridge on one of the accounts. Its use would otherwise have raised that account's readings with nothing counted beside it, so every project's tokens would have read as more points than they are. Calls running in parallel all count. Raw counts are kept per model, and the plugin weighs them as it weighs a session's turns.

## 0.6.1 (2026-11-08)

- A session's older reading of an account's week no longer counts as a new week. Calibration took any reading lower than the last as a reset and added the whole reading to the day's points. On 2026-11-08 two sessions on one account reported 40% and then 39%, and the day's record counted 42 points where the account had used 9. That made a point worth a third of the tokens it is, counted Wazeem Studio's 7.6 points as 24 and parked all its sessions within their budget. A new week is now told by its reset moment, which a calibration record keeps: only a reading whose week resets at least a day later starts counting from zero. A lower reading of the same week adds nothing, and the next rise counts from the highest.

## 0.6.0 (2026-11-07)

- Project budgets. `/account budget <points a day> [folder]` holds a project to so many points a day, a point being one percent of a Max 5x week; projects without a budget share what the accounts supply beyond the budgets, by their weights. Every session counts what its turns cost, weighted by model, and the accounts' own readings calibrate tokens to points. A project over its allowance so far (a quarter of a day ahead of the clock) has its sessions parked between turns: their tool calls are refused with the figures and when the day turns, and they go on by themselves once the allowance catches up. A turn in flight is never cut. `/account usage` ends with the budgets table. `CCA_BUDGET=off` turns parking off. Asked for on 2026-11-07, when two projects sharing five accounts needed one to last the week beside the other's daily films.

## 0.5.4 (2026-11-07)

- Sessions use an account's week to 99%, not 95%. The owner's call on 2026-11-07: every account is to be spent in full, and a turn stopped at the limit already moves on. A session now leaves at 99% of its week (was 95%), a planned move takes an account below 97% (was 90%), and a lighter session makes room for a heavier one from 95% (was 90%). The five-hour thresholds are unchanged. A move at 99% leaves about one point of room, so a long turn can still hit the limit mid-turn; the stopped-turn move then carries it on.

## 0.5.3 (2026-11-06)

- New sessions start on an account with room. They used to start on the default account whatever its usage: on 2026-11-06 that was an account at 99% of its week, so every new session ran its first turn there and moved only after it. The plugin now writes where a new session should start (`accounts/start`) at the end of every turn: the default while it has room, else the account a move would pick. cca starts new conversations there. A default you set afterwards wins until the next turn's end. `/account`, `/account usage` and `cca` show where new sessions start.
- A session whose shell folder had been deleted (a worktree it removed) could not save its usage or move: every command cc-accounts ran started in that folder and failed. They now run from `/`.
- A turn stopped by a per-model limit or a lost login is recognised again when Claude Code writes up to a dozen rows after the error, as 2.1.318 does, or when a screenshot row comes before it. The transcript's last megabyte is read, not its last six lines.
- After a switch in VS Code, nothing the panel or the old process asked is left waiting. A setting the old process never answered is replayed under the panel's own id. An interrupt is answered, since the turn has ended. Any other open request goes to the new process. A permission prompt the old process left open is withdrawn.
- A failure in a session's start, a turn's checks or `/account` is reported in the session log or the reply, not dropped silently.
- Two saves of one file from one session can no longer collide, a priority folder typed with `.` or `..` matches the folder sessions report, and `/account usage` calls an account spent at the same 99% the balancer uses.

## 0.5.2 (2026-11-06)

- A switch no longer doubles the session's scheduled wakeups. Claude Code now restores them itself when the conversation is resumed, but the follow-up still listed them and asked the conversation to set them again, so each move added a copy. On 2026-11-06 a one-shot job that posts a YouTube comment was doubled this way. The follow-up now only says why a turn stopped or was cut, and a planned move sends none.
- A VS Code tab opened before cca-stream moves at the leave line even when it holds wakeups. It used to stay until the limit stopped a turn, to keep wakeups it keeps anyway. `/account` no longer warns that such a switch ends them.

## 0.5.1 (2026-11-06)

- The balancer's log lines name each window with its figure: "levoro's 5-hour window is at 46% and its weekly window at 95%; moving this conversation to ceo-team". Before, "levoro's weekly window is at 5h 46%, week 95%" read as if the weekly window were at 46%. The status line keeps its short form.

## 0.5.0 (2026-11-06)

- Projects can matter more than others. `/account priority 3` gives the project you are in a weight of 3, and `/account priority 0.5 <folder>` gives any folder one. The weights live in `~/.claude-shared/accounts/priorities.json`. When a session picks an account to move to, each session already there counts by its project's weight, so lighter projects keep off the accounts heavier ones use. On an account past 75% of its five-hour window or 90% of its week, a session of a lighter project moves off when a heavier one shares the account, leaving the rest to it. It moves only to an account with plenty of room.
- A bigger plan carries more sessions: an account's load is divided by its plan size, read from its login record (a Max 20x counts four Max 5x plans).
- `/account usage` shows what is free on every account and when it resets, the sessions on each account, the projects and their weights, and the totals in Max 5x plans: free now, and free before sessions start moving off. `/account` ends with the total free.
- cca refuses the account names `default`, `usage`, `priority` and `now`, which `/account` reads as its own words.

## 0.4.6 (2026-11-06)

- New `cca remove <name>`, for an account whose plan has ended. It takes the account out of the table, so no session starts or moves there, and drops its usage reading and failure records. Its folder and login stay, so `cca add <name> <folder>` brings it back. It refuses `~/.claude`, which every account links, and the account new sessions start on.
- A refusal that does not clear on its own keeps sessions off the account for a day, not an hour. That covers a lost login, an organization that turned off Claude Code on its subscription, a hold and a billing failure. Before, every session that needed to move tried such an account again each hour. A usage limit is still tried again after an hour.

## 0.4.5 (2026-11-06)

- A per-model limit now holds back only sessions on that model family. Before, an account that hit its Fable cap was skipped for an hour by every session, including those on Opus or Sonnet, for which it still had room. The failure is recorded under the family of the session's model, `blocked/<account>/<family>.json`. A lost login, a hold or a billing failure, or a limit whose family cannot be told, still holds back every session (`blocked/<account>/account.json`).
- A usage limit the readings show (a 5-hour or weekly window at its limit) leaves no failure record. The readings already show it to every session, with its reset time, and an hour-long record could outlast a reset minutes away.
- cca removes day-old failure records along with day-old background records.

## 0.4.4 (2026-11-06)

- A session stopped by a limit the usage readings do not show now moves. That covers a per-model weekly cap (on 2026-10-26 one conversation hit its Fable limit 23 times in a row and stayed) and a login the account lost. The balancer reads the error class Claude Code writes to the transcript (`rate_limit`, `authentication_failed`, `billing_error` and the like). That class means the same as the StopFailure hook's word, but StopFailure only runs after the turn has completed.
- A session the limit stopped takes any account below the leave line, 90% of five hours or 95% of the week. Before, it waited for one below 70% and 90% and stayed stopped when none was.
- An account that failed a call for a reason of its own is skipped by every session for an hour, so sessions cannot bounce between accounts that both hit a per-model limit.
- A planned move is skipped when the full window resets within 15 minutes. A move makes the new account read the whole conversation uncached, and a limit hit in those minutes still moves at once.

## 0.4.3 (2026-11-06)

- A message sent as a switch begins is no longer lost. If the old process never took it, cca-stream sends it to the new one. If the switch cut short the turn it started, the reopened conversation is told to carry on.
- Scheduled wakeups are handed over with their prompts whole, including one set in the turn the usage limit stopped. They are read from CronList when the switch happens. The Stop hook's list clips prompts at 1000 characters and is not sent for a turn the limit stops.
- A VS Code switch now keeps every option the panel passed except those that pick the conversation, and that list is the one a terminal relaunch uses. Before, `--resume-session-at`, `--resume-drops-turn` and `--from-pr` survived a switch and could reopen the conversation at an old message.
- A move the usage limit forces ends the process once. Two timers could both carry it out and signal the process twice.
- A switch that cannot end its process is withdrawn, so the panel no longer hangs with its input held.
- Usage readings, conversation records and the default account are written to a temporary file and renamed into place, so a reader never takes a half-written reading for an empty account.
- `/account` in a VS Code tab opened before 0.4.0 names the wakeups the switch will end. The 0.4.1 entry said those wakeups were handed over; for such a tab they never were.
- Only a stream-json session runs under cca-stream. `cca <claude binary> ...` typed in a terminal runs Claude Code itself again.
- The shell tests unset `CCA_SHARED`, which a session started by cca 0.4.0 or later passes to the tests it runs.

## 0.4.2 (2026-11-06)

- The balancer prefers an account whose usage a session has reported over one nobody has measured. An unmeasured account was scored as empty, so a move could land on one that was itself nearly spent and bounce again; it is now a last resort.

## 0.4.1 (2026-11-06)

- A switch no longer loses the session's scheduled wakeups (`/loop`, ScheduleWakeup, CronCreate) without a word. The Stop hook now records them, and the reopened conversation gets a message listing each one to schedule again. This covers `/account` as well as the moves 0.4.0 added. A VS Code session started before 0.4.0 cannot get that message, so it keeps its wakeups and moves only when the limit stops a turn.

## 0.4.0 (2026-11-05)

- Sessions move off an account before its usage limit stops them. Every session saves its account's five-hour and weekly usage to `~/.claude-shared/accounts/usage/<account>.json`, so each one knows the accounts it is not on. At the end of a turn, a session whose account is at 90% of its five-hour window or 95% of its week moves to the signed-in account with the most room, counting the live sessions already on each so that sessions leaving together spread out. It waits for its background work as `/account` does. A turn the limit itself stopped moves at once and reopens with a message telling the conversation to carry on, naming any background work the move stopped, so the work continues with nobody typing. `CCA_BALANCE=off` turns the moves off.
- In VS Code a switch no longer waits for your next message. The wrapper keeps the panel's process alive (`libexec/cca-stream`), starts Claude Code under it, and when a switch ends Claude Code, starts it again on the new account in the same tab, replaying the panel's session setup.
- In a terminal, a switch that carries a follow-up reopens the conversation with it as the first prompt.
- The status line and `/account` show each account's last usage reading.
- `/account` no longer cuts work short. Ending the process for a switch stopped the turn in flight and every subagent, Monitor and background command, which then had to be resumed by hand. A switch now waits until the turn has ended and the background work has finished, replying at once with what it waits for, and happens on its own when the last task's notification turn ends. `/account <name> now` switches at once; `/account <current account>` cancels a queued switch. The plugin learns the session's background work from a Stop command hook, `record-tasks.py`, because hooks modules do not get the Stop event where the built-in security plugin is seated.
- `cca help` prints the whole comment block however long it is.

## 0.3.1 (2026-10-24)

- In VS Code, `/account` on a session in the middle of a turn ended the turn instead of the process, so the conversation ran twice: the old process beside the one the panel started on the new account. The switch now waits for the process to exit, sends SIGINT again to the now idle session, and SIGTERM last; a process that survives is reported in the session log.

## 0.3.0 (2026-10-23)

- User MCP servers live in one file, `~/.claude-shared/mcp.json`, which every session cca starts loads with `--mcp-config`. Server names, and so tool names, stay the same. At each start cca moves the user servers an account holds into the file, so no account keeps a copy; one added later with `claude mcp add --scope user` on any account is moved in the same way. Edit the file to change or remove a server. Before, 0.2.0 kept a copy in every account.
- `CCA_MCP_SYNC=off` stops the moving and the per-project sync; the file is still loaded.

## 0.2.0 (2026-10-23)

- MCP servers are the same on every account: user servers, a project's local servers, and your answers about a project's `.mcp.json` servers. A server added, changed or removed on one account changes on the others when they next start. Before, each account kept its own, so a session's tools depended on its account. `CCA_MCP_SYNC=off` turns this off.
- Folder trust and MCP servers sync before VS Code sessions start too, not only in a terminal. Without trust, VS Code sessions skipped an MCP server's `headersHelper` and the MCP servers and hooks an agent definition brings.
- Auto memory writes no longer ask for permission. Every account reached its memory through the link to the shared conversations, and Claude Code compares a memory write's real path with the memory folder's configured path, so the two never matched. cca now names the folder by its real path.
- `cca add` refuses a folder another account already uses.
- A preference saved from VS Code with an empty account table runs once instead of failing.
- The plugin's version matches the release again.

## 0.1.2 (2026-10-22)

- VS Code: the Claude in Chrome and memory dialogs save their setting to every account. Before, the extension's helper run went to the default account, so a panel on any other account kept reporting Claude in Chrome off and never connected it.

## 0.1.1 (2026-10-20)

- VS Code in WSL or over SSH: setup now sets the process wrapper in the editor server's machine settings, where a remote window reads it. Before, `/account` did not reach those windows.
- Setup also covers an editor that is installed but has no settings file yet.
- fish: setup writes fish syntax to `config.fish`. Other unknown shells get the lines to add.
- Running `cca init` again while Claude Code is open works; it only asks you to quit when it has folders to move.
- `install.sh` explains how to use WSL when run on Windows outside it, says "Updated" when run again, and installs a tag without git's detached-HEAD notes.
- The README is shorter, with step-by-step setup and Windows instructions.

## 0.1.0 (2026-10-20)

First release.

- `cca` runs Claude Code on several accounts, each its own config directory, with conversations, the session list and settings shared between them.
- `cca init`, `cca add`, `cca use`, `cca uninstall` and `install.sh` set it up and take it down.
- `claude --resume <id>` opens a conversation on the account it last ran on.
- The `/account` plugin moves a conversation to another account: in a terminal it reopens in place with the same options; in VS Code (and Cursor, Windsurf, VS Code Insiders, VSCodium) the next message continues on the new account.
- Folder trust is synced between accounts.
