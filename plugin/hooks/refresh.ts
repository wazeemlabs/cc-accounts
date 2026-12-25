// A session restarts in place after each compaction of its conversation, to
// give back the memory its process holds. Claude Code keeps what a session
// built up (messages, tool results, pictures, caches) in its JavaScript heap
// until the process exits: measured on 8 Dec 2026, sessions a day old held
// 380 to 670 MB, ones started or resumed within hours 130 to 170 MB. A
// resumed conversation is read from its last compaction on, so straight
// after one the reopened session works from exactly what the live one had.
//
// It restarts only where nothing is lost: the main loop's turn has ended, no
// other switch is pending, no page is open in a Playwright browser
// (browser.ts), and no subagent, workflow or remote agent runs. A
// watch, and a background shell that only waits (passive.ts), it ends, and
// the reopened conversation is asked in one message to start them again;
// with none, it is sent nothing and starts no turn. Scheduled prompts
// (CronCreate, /loop) Claude Code restores itself on resume. A draft in the
// prompt box is put back. The restart is the one a same-account move makes
// (switching.ts). CCA_COMPACT_RESTART=off turns it off; it is not
// CCA_REFRESH, a setting 0.15.0 removed that some may still have set.
import type { EngineInterface, On } from 'claude-code'
import { context, describeError, exitOf, processIds } from './context'
import { shellsWait } from './passive'
import { requestSwitch, waitingFor, type SwitchState } from './switching'

// Where the restarting process leaves its footprint and draft for the one
// that reopens the conversation: `$.store`, keyed by conversation.
const KEY = 'refresh:'
// How long after a restart its footprint is read: startup has settled.
export const SETTLE_MS = 30_000
// A restart reopens within seconds. A note older than this is from one whose
// exit failed, and the open that finds it was not that restart's: dropped.
const NOTE_MS = 2 * 60_000

export type Refresh = { due: boolean; checking: boolean }
type Note = { before: number | undefined; draft: string; at: number }

export function newRefresh(): Refresh {
  return { due: false, checking: false }
}

// "670 MB" from bytes.
export function megabytes(bytes: number): string {
  return `${Math.round(bytes / 2 ** 20)} MB`
}

// The Claude Code process's physical footprint in bytes (footprint.py), or
// undefined where it cannot be read; the restart does not depend on it.
async function footprint($: EngineInterface): Promise<number | undefined> {
  try {
    const read = await $.process.run(['python3', `${$.plugin.root}/hooks/footprint.py`], { cwd: '/' })
    const bytes = Number(read.stdout.trim())
    if (read.exitCode === 0 && Number.isFinite(bytes) && bytes > 0) return bytes
    $.ui.log(`could not read this session's memory: ${read.stderr.trim()}`, { to: 'debug' })
  } catch (error) {
    $.ui.log(`could not read this session's memory (${describeError(error)})`, { to: 'debug' })
  }
  return undefined
}

// What would be lost by ending the process now, in words, or the ids of the
// waiting shells it may end. Read from the process's own state first: while
// it holds, every turn's end asks again.
async function judge($: EngineInterface, state: SwitchState): Promise<{ held: string } | { ends: string[] }> {
  if (state.pending !== undefined || state.ending) return { held: 'a move is pending' }
  const wait = await waitingFor($, state)
  if (wait.turn) return { held: 'a turn is running' }
  if (state.pages.size > 0) return { held: 'a browser page is open' }
  const shells = wait.tasks.filter(task => task.type === 'shell')
  if (shells.length < wait.tasks.length) return { held: 'a subagent or workflow is running' }
  if (shells.length === 0) return { ends: [] }
  const ids = await processIds($)
  if (ids === undefined) return { held: 'a background shell runs, and its processes cannot be listed' }
  if (!(await shellsWait($, shells, ids.self))) return { held: 'a background shell is working' }
  return { ends: shells.map(shell => shell.id) }
}

// Restarts the session if a compaction is due one and nothing would be lost;
// otherwise the next turn's end checks again.
export async function refreshIfDue($: EngineInterface, state: SwitchState, refresh: Refresh): Promise<void> {
  if (!refresh.due || refresh.checking) return
  refresh.checking = true
  try {
    if ((await $.env.get('CCA_COMPACT_RESTART')) === 'off') {
      refresh.due = false
      return
    }
    // A -p run must end as a script expects, never come back as a session.
    if (!state.interactive) {
      refresh.due = false
      return
    }
    // Checked first: while it holds, every turn's end asks again, and these
    // read only the process's own state.
    const judged = await judge($, state)
    if ('held' in judged) {
      $.ui.log(`restart after compaction waits: ${judged.held}.`, { to: 'debug' })
      return
    }
    const sessionId = await $.session.id()
    const exit = await exitOf($, sessionId)
    const ctx = await context($)
    // A process cca did not start cannot be reopened by it.
    if (exit === undefined || ctx?.current === undefined) {
      refresh.due = false
      return
    }
    refresh.due = false
    const note: Note = { before: await footprint($), draft: (await $.prompt.read()).text, at: await $.clock.now() }
    await $.store.set(`${KEY}${sessionId}`, note)
    const asked = await requestSwitch($, state, ctx, exit, {
      target: ctx.current.name, force: false, by: 'person', restart: { ends: judged.ends },
    })
    if (asked.kind !== 'started') {
      // Something started while it was judged: never queued, judged again at
      // the next turn's end.
      state.pending = undefined
      refresh.due = true
      $.ui.log('restart after compaction waits: work started while it was judged.', { to: 'debug' })
    }
  } catch (error) {
    $.ui.log(`could not restart this session after its compaction (${describeError(error)}); it runs on.`)
  } finally {
    refresh.checking = false
  }
}

// In the reopened process: the draft goes back in the prompt box, and once
// startup has settled one line says what the restart freed.
export async function afterRefresh($: EngineInterface): Promise<void> {
  const key = `${KEY}${await $.session.id()}`
  const note = (await $.store.get(key)) as Note | undefined
  if (note === undefined) return
  await $.store.delete(key)
  if ((await $.clock.now()) - note.at > NOTE_MS) return
  if (note.draft !== '') {
    const { isFilled } = await $.prompt.fill({ text: note.draft, mode: 'replace' })
    // Not lost where the prompt box would not take it (a dialog over it).
    if (!isFilled) $.ui.log(`your draft from before the restart: ${note.draft}`)
  }
  await $.clock.after(SETTLE_MS, async () => {
    const after = await footprint($)
    const freed = note.before === undefined || after === undefined ? '' : `: ${megabytes(note.before)} → ${megabytes(after)}`
    $.ui.log(`restarted after compaction to free memory${freed}.`)
  })
}

// A compaction of the main conversation makes a restart due. A /compact (or a
// plugin's) between turns is acted on at once. An automatic one only at its
// turn's end, which register.ts calls refreshIfDue from: it can run as a
// prompt is sent, before the turn that prompt starts is counted, and a
// restart then would drop the prompt.
export function registerRefresh(on: On, state: SwitchState, refresh: Refresh): void {
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && result.skip === undefined) {
      refresh.due = true
      if (e.trigger !== 'auto' && !state.turn) await $.clock.after(0, () => refreshIfDue($, state, refresh))
    }
    return result
  })
}
