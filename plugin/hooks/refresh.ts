// A session restarts in place after each compaction of its conversation, to
// give back the memory its process holds. Claude Code keeps what a session
// built up (messages, tool results, pictures, caches) in its JavaScript heap
// until the process exits: measured on 8 Dec 2026, sessions a day old held
// 380 to 670 MB, ones started or resumed within hours 130 to 170 MB. A
// resumed conversation is read from its last compaction on, so straight
// after one the reopened session works from exactly what the live one had.
//
// It restarts only where nothing is lost: the main loop's turn has ended,
// no background work or watch runs, no scheduled prompt (CronCreate, /loop)
// waits, and no other switch is pending. A draft in the prompt box is put
// back. The restart is the one a same-account move makes (switching.ts),
// with no message to the reopened conversation, so it starts no turn.
// CCA_REFRESH=off turns it off.
import type { EngineInterface, On } from 'claude-code'
import { context, describeError, exitOf } from './context'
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

// What would be lost by ending the process now, in words, or undefined when
// nothing would.
async function blocker($: EngineInterface, state: SwitchState): Promise<string | undefined> {
  if (state.pending !== undefined || state.ending) return 'a move is pending'
  const wait = await waitingFor($, state)
  if (wait.turn) return 'a turn is running'
  if (wait.tasks.length > 0 || wait.watches.length > 0) return 'background work is running'
  // Scheduled prompts live in this process alone; a /loop's next wake-up is
  // one of them.
  const crons = await $.tool.call({ tool: 'CronList' })
  if (crons.deny !== undefined) return `the scheduled prompts could not be listed (${crons.deny})`
  if (crons.isError === true) return `the scheduled prompts could not be listed (${crons.text ?? 'an error'})`
  if (crons.result.jobs.length > 0) return 'a scheduled prompt waits'
  return undefined
}

// Restarts the session if a compaction is due one and nothing would be lost;
// otherwise the next turn's end checks again.
export async function refreshIfDue($: EngineInterface, state: SwitchState, refresh: Refresh): Promise<void> {
  if (!refresh.due || refresh.checking) return
  refresh.checking = true
  try {
    if ((await $.env.get('CCA_REFRESH')) === 'off') {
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
    const held = await blocker($, state)
    if (held !== undefined) {
      $.ui.log(`restart after compaction waits: ${held}.`, { to: 'debug' })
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
    const asked = await requestSwitch($, state, ctx, exit, { target: ctx.current.name, force: false, by: 'person' })
    if (asked.kind !== 'started') {
      // Something started between the check and the request: the move stays
      // queued behind it, and the next turn's end carries it out.
      $.ui.log(`restart after compaction queued behind work that started meanwhile.`, { to: 'debug' })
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
      if (e.trigger !== 'auto' && state.turns === 0) await $.clock.after(0, () => refreshIfDue($, state, refresh))
    }
    return result
  })
}
