// Carrying out a /account switch: ending this process so it reopens on the
// target account, once that stops nothing. Ending the process stops the turn
// in flight and all background work (subagents, shells, monitors), so a
// switch waits for the turn to end and the work to finish unless forced.
import type { EngineInterface } from 'claude-code'
import { elsewhere, isLostWatch, readNotes } from './artifacts'
import { describeTasks, describeWatches, ENDED_AGENT, endedIn, endRowsCommand, isWatch, nameTask, parseRecord, working, type Task } from './background'
import { jobsOf, keepJobs, nameStopped, type Job } from './jobs'
import { takeUnread } from './inbox'
import { restoreAndTell, saveCrons } from './crons'
import { accountStatus, followUpText, type Move, type Stop } from './usage'
import { context, describeError, exitOf, processIds, record, run, runOnTranscript, type Context } from './context'
import { keptFile, writeKept } from './keep'
import { save } from './saved'
import { ownContext, ownReading } from './survey'

// How this process ends for a switch, by how cca started it. A terminal: cca
// waits on the process, reads the switch file and resumes the conversation
// on the target account. VS Code: cca-stream waits on it the same way, with
// the panel still attached, when it gave the process a switch file; without
// one (a process started before cca-stream existed), the extension starts a
// new process at the next message, which cca opens on the recorded account.
// `supervisor`: cca-stream's pid, told when a switch it holds input for is
// withdrawn.
export type Exit =
  | { kind: 'terminal'; switchFile: string; sessionId: string }
  | { kind: 'stream'; pid: string; switchFile: string | undefined; supervisor: string | undefined; sessionId: string }

// The switch asked for and not carried out yet: from which account, and, for
// a move the account forced by stopping a turn, what stopped it. `by`: who
// asked, a person with /account or the balancer, which decides its own
// queued moves again at each turn's end (balance.ts).
export type Pending = {
  target: string
  force: boolean
  exit: Exit
  from: string | undefined
  stop: Stop | undefined
  by: 'person' | 'balancer'
  // A restart after compaction (refresh.ts): the same account, and `ends`,
  // the ids of background tasks judged to only wait, which it may end and
  // the reopened conversation is asked to start again. Absent: a move.
  restart?: { ends: readonly string[] }
}

// What a switch waits for: the turn in flight and the background work. The
// `watches` it ends without waiting (background.ts, isWatch), and the
// `followers` too: shells that only follow a cca job (jobs.ts), whose work
// runs under its own supervisor and goes on once the switch keeps it, the
// reopened conversation following it again. A move that waited for one
// waited for the job's whole run (2026-12-22: a session's moves sat queued
// behind test runs it followed for hours while its account ran out).
export type Wait = { turn: boolean; tasks: Task[]; watches: Task[]; followers: Task[] }

// One process's state: /account only ever ends its own process. A hot reload
// of the plugin loads the module again in the same process, so what must
// outlive one is saved in $.state (saved.ts).
export type SwitchState = {
  root: string | undefined
  // Whether a person is at the prompt (session.start): false for `-p` and the SDK.
  interactive: boolean
  // Whether a main-loop turn runs. Never a count: a turn's end that this load
  // of the plugin did not hear would leave one up for good, and a move or a
  // restart waiting for it for ever.
  turn: boolean
  tasks: Map<string, Task>
  pending: Pending | undefined
  ending: boolean
  // Whether a main-loop turn ended while the process was being ended: one a
  // message started after the switch was decided, which the switch cut short.
  cutTurn: boolean
  // The model that last answered a main-loop turn in this process.
  answered: string | undefined
  // The full window or failure a session that cannot move last told of, so
  // each is told once (balance.ts, stranded), and what its status line adds
  // while it lasts.
  stranded: string | undefined
  strandedNote: string | undefined
  // Whether this conversation called the Claude in Chrome tools (browser.ts).
  browser: boolean
  // The Playwright servers this conversation has pages open in (browser.ts).
  pages: ReadonlySet<string>
  // What stopped the session's last turn while no account had room to move
  // to: it checks again until it can go on (balance.ts, recheck).
  waiting: Stop | undefined
}

export function newState(): SwitchState {
  return {
    root: undefined,
    interactive: false,
    turn: false,
    tasks: new Map(),
    pending: undefined,
    ending: false,
    cutTurn: false,
    answered: undefined,
    stranded: undefined,
    strandedNote: undefined,
    browser: false,
    pages: new Set(),
    waiting: undefined,
  }
}

// Where the plugin's Stop hook (record-tasks.py) leaves a session's
// background work, and where turn.start marks a turn in flight.
export function recordFile(root: string, sessionId: string): string {
  return `${root}/background/${sessionId}`
}

// Whether something waits on this process to reopen the conversation.
function reopens(exit: Exit): boolean {
  return exit.switchFile !== undefined
}

// `Switched to work`, and what then happens, of `it` or of a name.
export function leadOf(exit: Exit, target: string): string {
  return reopens(exit) ? `Switching to ${target}` : `Switched to ${target}`
}

export function afterOf(exit: Exit, noun: string): string {
  if (!reopens(exit)) return `your next message continues this conversation on ${noun}.`
  return exit.kind === 'terminal'
    ? `this session closes and reopens on ${noun}.`
    : `this conversation reopens on ${noun} in this tab.`
}

// `this turn and 1 background task (shell "npm test")`
export function describeWait(wait: Wait): string {
  const parts = [wait.turn ? 'this turn' : '', wait.tasks.length > 0 ? describeTasks(wait.tasks) : '']
  return parts.filter(part => part !== '').join(' and ')
}

// `stopping 1 background task (shell "npm test") and ending 2 watches`, or
// nothing where the switch ends neither.
export function describeEnding(wait: Wait): string {
  const waited = describeWait(wait)
  const followed = wait.followers.length
  const parts = [
    waited === '' ? '' : `stopping ${waited}`,
    wait.watches.length > 0 ? `ending ${describeWatches(wait.watches)}` : '',
    followed > 0 ? `keeping ${followed} cca job${followed === 1 ? '' : 's'} running to follow again` : '',
  ]
  return parts.filter(part => part !== '').join(' and ')
}

// Takes the tasks that have ended since they were listed off the session's
// work, as the transcript records their ends. Not subagents: one that ended
// can be sent on again, and the agent list says which run. Where the
// transcript cannot be read, what was known stands.
async function dropEnded($: EngineInterface, state: SwitchState): Promise<void> {
  const command = endRowsCommand([...state.tasks.values()].filter(task => task.type !== 'subagent').map(task => task.id))
  if (command === undefined) return
  const ctx = await context($)
  if (ctx === undefined) return
  try {
    const { exitCode, stdout, stderr } = await runOnTranscript($, ctx.shared, await $.session.id(), command)
    if (exitCode !== 0 || stderr.trim() !== '') throw new Error(stderr.trim() || `exit ${exitCode}`)
    for (const id of endedIn(stdout)) state.tasks.delete(id)
  } catch (error) {
    $.ui.log(`could not read which background work has ended (${describeError(error)}).`)
  }
}

// The work a switch would stop now. The agent list is live; shells, monitors
// and workflows are as the last turn's Stop hook listed them, with the ones
// tool calls started since, less those that have ended.
export async function waitingFor($: EngineInterface, state: SwitchState): Promise<Wait> {
  await dropEnded($, state)
  for (const agent of await $.agent.list()) {
    if (ENDED_AGENT.has(agent.status)) state.tasks.delete(agent.id)
    else if (agent.status !== 'idle' && !state.tasks.has(agent.id)) {
      state.tasks.set(agent.id, { id: agent.id, type: 'subagent', description: agent.description })
    }
  }
  const all = [...state.tasks.values()]
  const busy = working(all)
  const jobs = await jobsOf($, busy)
  return {
    turn: state.turn,
    tasks: busy.filter(task => !jobs.has(task.id)),
    watches: all.filter(isWatch),
    followers: busy.filter(task => jobs.has(task.id)),
  }
}

// At a main-loop turn's end: the work its Stop hook listed replaces what was
// known. A turn that ended without Stop (interrupted, an API error such as a
// usage limit) left the mark turn.start wrote, and what was known stands.
export async function readRecord($: EngineInterface, state: SwitchState): Promise<void> {
  if (state.root === undefined) return
  const file = recordFile(state.root, await $.session.id())
  if (!(await $.fs.exists(file))) return
  const found = parseRecord(await $.fs.read(file))
  if (found === undefined) {
    $.ui.log(`${file} is not a task list; /account goes by the background work it saw start.`)
    return
  }
  if (found.kind !== 'tasks') return
  const known = state.tasks
  state.tasks = new Map()
  // The list has no output paths: those the tool calls gave are kept.
  for (const task of found.tasks) {
    const output = known.get(task.id)?.output
    state.tasks.set(task.id, output === undefined ? task : { ...task, output })
  }
}

// Whether a process still runs.
async function alive($: EngineInterface, pid: string): Promise<boolean> {
  const { exitCode } = await run($, ['kill', '-0', pid])
  return exitCode === 0
}

// Ends this process so the extension restarts the conversation on the target
// account. SIGINT ends an idle stream-json session with exit 0. A switch waits
// for the turn to end, but a forced one, or a turn a queued message starts
// between the check and the signal, finds the session mid-turn, where the
// first SIGINT only stops the turn (2026-10-24: two processes on one
// conversation). So each signal is followed by a wait for the exit, the
// second SIGINT ends the now idle session, and SIGTERM is the last resort
// (exit 143, which the panel shows as a failure, though the conversation
// still reopens at the next message). `between` runs before each signal
// after the first, while the process still runs. The waits stay well inside
// a dispatch's budget.
const END_STEPS: readonly { signal: string; waitMs: number }[] = [
  { signal: '-INT', waitMs: 3000 },
  { signal: '-INT', waitMs: 2000 },
  { signal: '-TERM', waitMs: 2000 },
]
const END_POLL_MS = 500

export async function endProcess($: EngineInterface, pid: string, between: () => Promise<void>): Promise<string | undefined> {
  for (const [index, step] of END_STEPS.entries()) {
    if (index > 0) await between()
    const { exitCode, stderr } = await run($, ['kill', step.signal, pid])
    if (exitCode !== 0) return `kill ${step.signal} failed: ${stderr.trim()}`
    for (let waited = 0; waited < step.waitMs; waited += END_POLL_MS) {
      await $.clock.sleep(END_POLL_MS)
      if (!(await alive($, pid))) return undefined
    }
  }
  return `still running after ${END_STEPS.map(step => `SIG${step.signal.slice(1)}`).join(', ')}`
}

// Stops, through Claude Code's TaskStop, the background work a switch in a
// terminal ends, before /exit: /exit with work still running asks the person
// whether to stop it and waits for the answer, so a switch that left work
// running was not automatic (a restart sat at that question for three and a
// half hours, 9 Dec 2026). The stops run side by side, to keep short the time
// in which a new message could start a turn /exit would cut. A task that
// ended meanwhile answers with an error: that one is logged and the others
// are stopped all the same. Each task stopped leaves `state.tasks`, so a
// switch that then cannot exit does not wait for work that is gone.
export async function stopTasks($: EngineInterface, state: SwitchState, tasks: readonly Task[]): Promise<void> {
  const answers = await Promise.allSettled(tasks.map(task => $.tool.call({ tool: 'TaskStop', task_id: task.id })))
  for (const [index, settled] of answers.entries()) {
    const task = tasks[index]
    if (task === undefined) continue
    if (settled.status === 'rejected') {
      $.ui.log(`could not stop ${nameTask(task)} before the switch (${describeError(settled.reason)}).`)
      continue
    }
    const answer = settled.value
    const refused = answer.deny ?? (answer.isError === true ? (answer.text || 'TaskStop reported an error') : undefined)
    if (refused === undefined) state.tasks.delete(task.id)
    else $.ui.log(`could not stop ${nameTask(task)} before the switch: ${refused}`)
  }
}

// Line one: the account and the conversation; the rest: the follow-up.
export function switchRequest(target: string, sessionId: string, followUp: string | undefined): string {
  return `${target} ${sessionId}\n${followUp === undefined ? '' : `${followUp}\n`}`
}

// A switch that could not end the process is withdrawn: nothing should
// reopen the conversation when this process ends some other way, and
// cca-stream, which holds the panel's input while the switch file exists,
// is told to pass it to this process again.
async function withdraw($: EngineInterface, exit: Exit): Promise<void> {
  if (exit.kind !== 'stream' || exit.switchFile === undefined) return
  for (const file of [exit.switchFile, keptFile(exit.switchFile)]) {
    const removed = await run($, ['rm', '-f', file])
    if (removed.exitCode !== 0) throw new Error(`could not remove ${file}: ${removed.stderr.trim()}`)
  }
  if (exit.supervisor === undefined) return
  const told = await run($, ['kill', '-USR1', exit.supervisor])
  if (told.exitCode !== 0) throw new Error(`could not tell cca-stream ${exit.supervisor}: ${told.stderr.trim()}`)
}

// As a terminal session ends: when a request waits for cca to reopen it, a
// process that then hangs on its way out is ended from outside
// (end_guard.py). Started here and not with /exit, because `session.end` comes
// once Claude Code quits for certain: an /exit that still asks the person
// something is never cut. Never rejects.
export async function guardEnd($: EngineInterface, sessionId: string): Promise<void> {
  try {
    const exit = await exitOf($, sessionId)
    if (exit?.kind !== 'terminal' || !(await $.fs.exists(exit.switchFile))) return
    const ids = await processIds($)
    if (ids === undefined) throw new Error('could not read this process id')
    const { exitCode, stderr } = await run($, ['python3', '-I', `${$.plugin.root}/hooks/end_guard.py`, ids.self])
    if (exitCode !== 0) throw new Error(stderr.trim() || `exit ${exitCode}`)
  } catch (error) {
    $.ui.log(`nothing ends this process if it hangs while it quits (${describeError(error)}).`, { to: 'debug' })
  }
}

// Ends this process for `pending`; `move` is what the reopened conversation
// is told. A turn a message started after the switch was decided (one the
// panel queued as the last turn ended) is cut short by the first SIGINT, so
// before the next signal the request is rewritten to tell the conversation
// to carry on, unless the person forced the switch to stop the work.
async function runExit($: EngineInterface, state: SwitchState, pending: Pending, move: Move): Promise<boolean> {
  const { exit, target } = pending
  const ask = async (followUp: string | undefined) => {
    if (exit.switchFile === undefined) return
    await $.fs.write(exit.switchFile, switchRequest(target, exit.sessionId, followUp))
  }
  // Before the request: whoever reads the request reads this with it.
  if (exit.switchFile !== undefined) await writeKept($, exit.switchFile, target, exit.sessionId)
  await ask(followUpText(move))
  if (exit.kind === 'terminal') {
    try {
      await $.command.run({ command: 'exit', args: '' })
      return true
    } catch (error) {
      $.ui.log(`/exit failed (${describeError(error)}); exit and cca will switch.`)
      return false
    }
  }
  let toldCut = false
  const failure = await endProcess($, exit.pid, async () => {
    if (toldCut || pending.force || !(state.cutTurn || state.turn)) return
    toldCut = true
    await ask(followUpText({ ...move, interrupted: true }))
  })
  if (failure === undefined) return true
  $.ui.log(
    `could not end this session (${failure}), so it runs on as it is; ` +
      `close this tab and reopen the conversation to move it to ${target}.`,
  )
  await withdraw($, exit)
  return false
}

// Ends this process for the pending switch once nothing it would stop is
// running, or at once when forced. Runs from a timer, never inside a
// command: a command cannot run /exit from inside itself.
export async function carryOut($: EngineInterface, state: SwitchState): Promise<void> {
  if (state.pending === undefined || state.ending) return
  if (!state.pending.force) {
    const target = state.pending.target
    let wait: Wait
    try {
      wait = await waitingFor($, state)
    } catch (error) {
      // The pending switch stays; the next turn's end tries it again.
      $.ui.log(`the switch to ${target} failed (${describeError(error)}); type /account ${target} again.`)
      return
    }
    const ends = state.pending.restart?.ends ?? []
    // A restart left here is dropped at the turn's end and judged again
    // (register.ts): what it would end may have started working.
    if (wait.turn || wait.tasks.some(task => !ends.includes(task.id))) return
  }
  // Claimed before anything else is awaited: another timer that got this far
  // meanwhile (a forced move schedules one, and so does its turn's end)
  // stops here.
  const pending = state.pending
  if (pending === undefined || state.ending) return
  state.pending = undefined
  state.ending = true
  state.cutTurn = false
  const { exit, target, from, stop, restart } = pending
  // The cca jobs whose followers this switch ends: their work runs on.
  let kept: Job[] = []
  // The accounts folder this switch wrote the session's scheduled prompts
  // under, once it has.
  let savedUnder: string | undefined
  try {
    await save($, state)
    // What the reopened conversation is told, as things stand now: the work a
    // forced move stops, which one the account forced asks it to start again.
    // Only a switch file carries a follow-up.
    // The artifacts the conversation leaves on other accounts: their watches
    // cannot be started again on this one, so they are named with them.
    const left = state.root === undefined ? [] : elsewhere(await readNotes($, state.root, exit.sessionId), target)
    // A move nothing forced ends only watches and the tasks a restart judged
    // to only wait.
    const ended = await waitingFor($, state)
    const ends = ended.tasks.filter(task => restart?.ends.includes(task.id) === true)
    // Work that started while the switch was saved (a message the person sent
    // meanwhile) holds a switch nothing forced, as it did before: the switch
    // is queued again, and the turn's end judges it again.
    if (!pending.force && (ended.turn || ends.length < ended.tasks.length)) {
      state.pending = pending
      await save($, state)
      $.ui.log(`the switch to ${target} waits: work started while it was prepared.`, { to: 'debug' })
      return
    }
    // Ended: everything still running, which a switch nothing forced gets
    // here with only when that is watches, followers of cca jobs and the
    // tasks a restart may end.
    const all = [...ended.tasks, ...ended.followers, ...ended.watches]
    // Named to the reopened conversation: the work the account forced it to
    // stop, and every watch, an artifact's among them (whether Claude Code
    // arms a watch stopped this way again on resume is not promised, and
    // starting one that runs already changes nothing). A person who forced a
    // switch knows the work it stopped.
    const named = stop === undefined ? [...ends, ...ended.followers, ...ended.watches] : all
    // A shell that follows a cca job is kept running before its follower
    // ends, by /exit's stops or by the signals that end a stream session.
    const jobs = await jobsOf($, all)
    kept = [...jobs.values()]
    try {
      kept = await keepJobs($, kept)
    } catch (error) {
      // A job that cannot be kept would stop with its follower. A move
      // nothing forced waits for it as for any work, and each turn's end
      // tries again; anything else fails below, which removes the keep files.
      if (pending.force || restart !== undefined) throw error
      await unkeep($, kept)
      kept = []
      state.pending = pending
      await save($, state)
      $.ui.log(`the switch to ${target} waits: ${describeError(error)}.`)
      return
    }
    const stopped = named.filter(task => !isLostWatch(task.description, left)).map(task => nameStopped(task, jobs.get(task.id), kept))
    // Only /exit asks about running work; the signals that end a stream
    // session do not, and a stream switch that cannot end the process runs on
    // with its work.
    if (exit.kind === 'terminal') await stopTasks($, state, all)
    // Messages from other sessions still unread go with the follow-up: the
    // process that holds them in memory is about to end.
    const ctx = state.root === undefined ? undefined : await context($)
    const unread = ctx === undefined ? [] : await takeUnread($, ctx.root, ctx.shared, exit.sessionId)
    // Scheduled prompts are taken off last, so a switch that fails before
    // here leaves them set; the reopened process sets them again (crons.ts).
    // One that cannot be listed stays set: the move goes on, and the exit may
    // ask about it.
    if (ctx !== undefined) {
      const count = await saveCrons($, ctx.root, exit.sessionId).catch((error: unknown) => {
        $.ui.log(`could not take this session's scheduled prompts off for the move (${describeError(error)}); the exit may ask about them.`)
        return 0
      })
      if (count > 0) savedUnder = ctx.root
    }
    const exited = await runExit($, state, pending, {
      from, to: target, stop, interrupted: false, stopped, left, browser: state.browser, pages: state.pages.size > 0, unread, ...(restart && { restart: true }),
    })
    // A process that could not end runs on: its scheduled prompts go back now,
    // and its followers still follow their jobs. A terminal's were stopped
    // before the exit, so there the jobs are left to run on.
    if (!exited && exit.kind !== 'terminal') await unkeep($, kept)
    if (!exited && savedUnder !== undefined) await restoreAndTell($, savedUnder, exit.sessionId)
  } catch (error) {
    $.ui.log(`the switch to ${target} failed (${describeError(error)}); type /account ${target} again.`)
    if (savedUnder !== undefined) await restoreAndTell($, savedUnder, exit.sessionId)
    await unkeep($, kept)
  } finally {
    state.ending = false
  }
}

// The session runs on: a TaskStop of a job's follower stops its work again.
async function unkeep($: EngineInterface, jobs: readonly Job[]): Promise<void> {
  for (const job of jobs) {
    const removed = await run($, ['rm', '-f', `${job.dir}/keep`])
    if (removed.exitCode !== 0) $.ui.log(`cca job ${job.id} keeps running when its follower is stopped: ${removed.stderr.trim()}`)
  }
}

// What requestSwitch did: started the switch (it runs once the caller's
// command or hook has returned), queued it behind `wait`, or, for a process
// cca did not start, only recorded the account for the conversation's next open.
export type SwitchAsked =
  | { kind: 'started'; exit: Exit; stopping: Wait }
  | { kind: 'queued'; exit: Exit; wait: Wait }
  | { kind: 'recorded' }

// Moves this conversation to `target`: /account's switch and the balancer's.
// The conversation is recorded on `target` at once, so it opens there however
// this process ends; the process ends once its turn and background work have
// finished, or at once when forced. A newer request replaces a queued one.
export async function requestSwitch(
  $: EngineInterface,
  state: SwitchState,
  ctx: Context,
  exit: Exit | undefined,
  ask: { target: string; force: boolean; stop?: Stop; by: Pending['by']; restart?: Pending['restart'] },
): Promise<SwitchAsked> {
  await record($, ctx, await $.session.id(), ask.target)
  if (exit === undefined) return { kind: 'recorded' }
  state.pending = {
    target: ask.target, force: ask.force, exit, from: ctx.current?.name, stop: ask.stop, by: ask.by,
    ...(ask.restart && { restart: ask.restart }),
  }
  const wait = await waitingFor($, state)
  const ends = ask.restart?.ends ?? []
  if (ask.force || (!wait.turn && wait.tasks.every(task => ends.includes(task.id)))) {
    await $.clock.after(0, () => carryOut($, state))
    return { kind: 'started', exit, stopping: wait }
  }
  return { kind: 'queued', exit, wait }
}

// Drops the queued switch: the conversation stays recorded on the account it
// runs on, and the status line shows that account again.
export async function dropSwitch($: EngineInterface, state: SwitchState, ctx: Context): Promise<void> {
  const stay = ctx.current?.name
  state.pending = undefined
  await save($, state)
  if (stay === undefined) return
  await record($, ctx, await $.session.id(), stay)
  $.ui.status(accountStatus(stay, await ownReading($, stay), await $.clock.now(), state.strandedNote, await ownContext($)))
}
