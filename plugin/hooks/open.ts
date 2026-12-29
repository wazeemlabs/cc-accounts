// The conversations open in terminals, so that `cca reopen` can bring back
// the ones whose window was closed, or that a restart or a crash ended.
//
// Each has a record, open/<conversation id>.json, for as long as it is on
// screen: written as it starts or is picked with /resume and at each turn's
// start and end, and removed when the person leaves it (/exit, ctrl+c, /clear, another
// conversation). What ends a session from outside leaves the record: a closed
// window reaches this process as `other`, which stamps the time, and a power
// cut reaches it as nothing, which the dead pid tells. The exit status cannot
// tell them apart: a session whose terminal closed exits 0, as /exit does
// (2.1.357).
//
// VS Code and the desktop app reopen their own sessions; only those cca runs
// in a terminal are recorded. Where a session's tab is comes from
// open_sessions.py, which asks Ghostty about every tab at once.
import type { EngineInterface, SessionEndReason } from 'claude-code'
import { context, describeError, exitOf, processIds, run, updateFile, writeAtomic } from './context'
import { modeNow } from './keep'
import type { SwitchState } from './switching'

// As open_sessions.py reads it. `started` is when the process started, in
// UTC as ps prints it: with the pid it names the process, which a pid alone
// does not once it is reused. Times are in milliseconds.
export type OpenRecord = {
  sessionId: string
  pid: number
  started: string
  tty: string
  cwd: string
  term: string
  name: string
  mode: string | undefined
  // Whether a turn was running: one still marked when the process is gone was
  // cut off, and stays so in the next process until a turn runs there. A turn
  // the person stopped with Esc ends, and clears it.
  working: boolean
  // The cca it runs under, which starts it again for a move or a restart.
  cca: number
  at: number
  closedAt?: number
}

// What this process knows of itself, the conversation it recorded last ('' when
// that one has left the screen and the next is not recorded yet), and the one
// the person ended it on.
export type Open = {
  self: { pid: number; started: string; tty: string } | undefined
  noted: string | undefined
  left: string | undefined
}

export function newOpen(): Open {
  return { self: undefined, noted: undefined, left: undefined }
}

export function openFile(root: string, sessionId: string): string {
  return `${root}/open/${sessionId}.json`
}

// The ends that take a conversation off the screen because the person, or
// the plugin's removal, asked for it. `other` is the one that is left.
const LEFT_SCREEN: ReadonlySet<SessionEndReason> = new Set(['prompt_input_exit', 'logout', 'clear', 'resume', 'unload'])
// Of those, the ones the process ends with.
export const LEFT_PROCESS: ReadonlySet<SessionEndReason> = new Set(['prompt_input_exit', 'logout'])

// `ttys003  Wed Dec 23 18:51:36 2026`: the terminal and the start time.
export function parseSelf(text: string): { tty: string; started: string } | undefined {
  const [tty, ...started] = text.trim().split(/\s+/)
  return tty !== undefined && started.length === 5 ? { tty, started: started.join(' ') } : undefined
}

async function selfNow($: EngineInterface): Promise<Open['self']> {
  const ids = await processIds($)
  if (ids === undefined) throw new Error('could not read this process id')
  const { exitCode, stdout, stderr } = await run($, ['env', 'TZ=UTC0', 'LC_ALL=C', 'ps', '-o', 'tty=,lstart=', '-p', ids.self])
  const found = exitCode === 0 ? parseSelf(stdout) : undefined
  if (found === undefined) throw new Error(`could not read when process ${ids.self} started: ${stderr.trim() || JSON.stringify(stdout)}`)
  return { pid: Number(ids.self), ...found }
}

// The session's name in Claude Code's registry; '' before it has one.
async function nameNow($: EngineInterface, shared: string, pid: number): Promise<string> {
  const file = `${shared}/sessions/${pid}.json`
  if (!(await $.fs.exists(file))) return ''
  try {
    const { name } = JSON.parse(await $.fs.read(file)) as { name?: unknown }
    return typeof name === 'string' ? name : ''
  } catch {
    // Caught while Claude Code rewrites it: the next turn's end reads it again.
    return ''
  }
}

// Whether the conversation's last process, not this one, left a turn cut off.
async function cutBefore($: EngineInterface, self: NonNullable<Open['self']>, file: string): Promise<boolean> {
  if (!(await $.fs.exists(file))) return false
  const last = JSON.parse(await $.fs.read(file)) as Partial<OpenRecord>
  return last.working === true && !(last.pid === self.pid && last.started === self.started)
}

// Records the conversation on screen. Never rejects: a failure is said, and
// costs only `cca reopen` this session.
export async function noteOpen($: EngineInterface, state: SwitchState, open: Open): Promise<void> {
  try {
    const ctx = await context($)
    const sessionId = await $.session.id()
    if (ctx === undefined || !state.interactive || sessionId === open.left) return
    if ((await exitOf($, sessionId))?.kind !== 'terminal') return
    open.self ??= await selfNow($)
    const self = open.self
    if (self === undefined) return
    const term = (await $.env.get('TERM_PROGRAM')) ?? ''
    const record: Omit<OpenRecord, 'working'> = {
      sessionId,
      ...self,
      cwd: await $.session.root(),
      term,
      name: await nameNow($, ctx.shared, self.pid),
      mode: await modeNow($),
      cca: Number(await $.env.get('CCA_PID')),
      at: await $.clock.now(),
    }
    const file = openFile(ctx.root, sessionId)
    await updateFile(file, async () => {
      // Left while this was being read: it stays off the list.
      if (open.left === sessionId) return
      await run($, ['mkdir', '-p', `${ctx.root}/open`])
      const working = state.turn || (await cutBefore($, self, file))
      await writeAtomic($, file, `${JSON.stringify({ ...record, working })}\n`)
    })
    // One tab shows one conversation: the one before leaves the list, whether
    // or not its end was heard.
    const before = open.noted
    open.noted = sessionId
    if (before && before !== sessionId) await forgetOwn($, open, ctx.root, before)
    // Not waited for: Ghostty takes a third of a second to answer. A turn's
    // start moves no tab, and its end asks again.
    if (term === 'ghostty' && !state.turn) void notePlaces($, ctx.root)
  } catch (error) {
    $.ui.log(`could not record this session as open (${describeError(error)}); cca reopen will not know it.`, { to: 'debug' })
  }
}

// Where every session's tab is now. Never rejects.
async function notePlaces($: EngineInterface, root: string): Promise<void> {
  try {
    const { exitCode, stderr } = await run($, ['python3', '-I', `${$.plugin.root}/hooks/open_sessions.py`, '--root', root])
    if (exitCode !== 0) throw new Error(stderr.trim() || `exit ${exitCode}`)
  } catch (error) {
    $.ui.log(`could not read where the sessions' tabs are (${describeError(error)}); cca reopen puts them in one window.`, { to: 'debug' })
  }
}

// The conversation is off the list: the person left it, or closed it.
export async function forgetOpen($: EngineInterface, root: string, sessionId: string): Promise<void> {
  const file = openFile(root, sessionId)
  await updateFile(file, async () => {
    const { exitCode, stderr } = await run($, ['rm', '-f', file])
    if (exitCode !== 0) throw new Error(`could not remove ${file}: ${stderr.trim()}`)
  })
}

// The record as this process left it: undefined when it is gone, or when
// another tab has the conversation open and has recorded it since.
async function ownRecord($: EngineInterface, open: Open, file: string): Promise<OpenRecord | undefined> {
  if (!(await $.fs.exists(file))) return undefined
  const record = JSON.parse(await $.fs.read(file)) as OpenRecord
  return record.pid === open.self?.pid ? record : undefined
}

async function forgetOwn($: EngineInterface, open: Open, root: string, sessionId: string): Promise<void> {
  if ((await ownRecord($, open, openFile(root, sessionId))) !== undefined) await forgetOpen($, root, sessionId)
}

async function stampClosed($: EngineInterface, open: Open, root: string, sessionId: string): Promise<void> {
  const file = openFile(root, sessionId)
  await updateFile(file, async () => {
    const record = await ownRecord($, open, file)
    if (record === undefined) return
    await writeAtomic($, file, `${JSON.stringify({ ...record, closedAt: await $.clock.now() })}\n`)
  })
}

// The conversation `sessionId` ends, for `reason`. Never rejects.
export async function endOpen($: EngineInterface, open: Open, sessionId: string, reason: SessionEndReason): Promise<void> {
  if (open.noted !== sessionId) return
  try {
    const ctx = await context($)
    if (ctx === undefined) return
    if (LEFT_SCREEN.has(reason)) {
      if (LEFT_PROCESS.has(reason)) open.left = sessionId
      else open.noted = ''
      await forgetOwn($, open, ctx.root, sessionId)
    } else {
      await stampClosed($, open, ctx.root, sessionId)
    }
  } catch (error) {
    $.ui.log(`could not record how this session ended (${describeError(error)}).`, { to: 'debug' })
  }
}

// A conversation picked with /resume, /branch or `claude --resume`'s list, or
// started by /clear, takes the screen without a session.start: the session's
// next change of state is under its id.
export async function followOpen($: EngineInterface, state: SwitchState, open: Open): Promise<void> {
  if (open.noted !== undefined && open.noted !== (await $.session.id())) await noteOpen($, state, open)
}
