// What a move keeps of the session as it runs: its model, its effort and its
// permission mode. A
// new process starts on the model and effort Claude Code is configured with,
// not the ones the session ran on, so a model picked with /model (the VS
// Code panel then replayed its own older pick) and an effort set for the
// session alone were lost at every move (2026-11-14: a session on Fable 5.2
// came back on Opus 5.5). Before it ends the process, the plugin writes them
// beside the switch file, one `<name> <value>` line each; cca and cca-stream
// start the new process with them (cca-keep-args, kept_options). The
// permission mode is the one in force now, Shift+Tab's included: the new
// process otherwise starts in the mode its first launch named, and a session
// moved out of bypass came back asking for every command (2026-12-12).
//
// The file also names the hand-over (`own <own.py options as JSON>`): the
// conversation is given to the account it reopens on (hooks/own.py) by
// cca-keep-args, which cca runs after this process has exited and before it
// starts the next. It cannot be done from here: a session writes a
// `session-owner` row with its own account when it exits, and one such row
// is enough for Claude Code to stop the resume at "This session belongs to
// another account". A cca started before 0.33.0 does no hand-over itself,
// but runs cca-keep-args from disk, so it gets this one.
import type { EngineInterface } from 'claude-code'
import { configFileOf } from './accounts'
import { context, describeError, run, runOnTranscript, writeAtomic } from './context'
import { transcriptArgs } from './prune'

// The modes `claude --permission-mode` takes (2.1.341; it lists `manual` and
// takes `default`, the engine's own name for it).
export const MODES: ReadonlySet<string> = new Set(['default', 'manual', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions'])
// The engine's permission mode, as settings spell it.
const MODE = { plugin: 'engine', key: 'mode' } as const
// The levels `claude --effort` takes (2.1.325).
export const EFFORTS: ReadonlySet<string> = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
// The query sources of main-loop requests: the VS Code panel's (stream-json)
// and a terminal's. Subagents, titles and compaction record others. A session
// with an output style adds it after a colon (2.1.339:
// `repl_main_thread:outputStyle:Concise`), so the name before it counts.
const MAIN_SOURCES: ReadonlySet<string> = new Set(['sdk', 'repl_main_thread'])
const MAIN_SOURCE_PATTERN = '"querySource":"(sdk|repl_main_thread)(:[^"]*)?"'

export function isMainSource(querySource: string): boolean {
  return MAIN_SOURCES.has(querySource.split(':')[0] ?? '')
}
// A model id or alias as Claude Code takes it: `claude-fable-5-2[1m]`, `opus`.
const MODEL = /^[A-Za-z0-9._:/[\]-]+$/

export type Kept = { model: string | undefined; effort: string | undefined; mode?: string | undefined }

export function keptFile(switchFile: string): string {
  return `${switchFile}.keep`
}

export function formatKept(kept: Kept): string {
  const line = (name: string, value: string | undefined) => (value === undefined ? '' : `${name} ${value}\n`)
  return line('model', kept.model) + line('effort', kept.effort) + line('mode', kept.mode)
}

export function formatOwn(own: string[] | undefined): string {
  return own === undefined ? '' : `own ${JSON.stringify(own)}\n`
}

// own.py's options that give conversation `sessionId` to account `target`;
// undefined, and said, when the account is not on record.
async function ownArgs($: EngineInterface, target: string, sessionId: string): Promise<string[] | undefined> {
  const ctx = await context($)
  const account = ctx?.accounts.find(candidate => candidate.name === target)
  if (ctx === undefined || account === undefined) {
    $.ui.log(`account ${target} is not on record, so this conversation is not given to it; Claude Code may ask to change login or copy it.`)
    return undefined
  }
  return [...transcriptArgs(ctx), '--config', configFileOf(account, ctx.home), '--session', sessionId]
}

// The effort of the main-loop request in `rows`, the transcript's api-request
// rows (the last one counts), when it names a level --effort takes.
export function effortIn(rows: string): string | undefined {
  for (const line of rows.split('\n').reverse()) {
    let row: unknown
    try {
      row = JSON.parse(line)
    } catch {
      // A row cut by the read, or a blank line: not the request.
      continue
    }
    if (typeof row !== 'object' || row === null) continue
    const { type, querySource, params } = row as { type?: unknown; querySource?: unknown; params?: { output_config?: { effort?: unknown } } }
    if (type !== 'api-request' || typeof querySource !== 'string' || !isMainSource(querySource)) continue
    const effort = params?.output_config?.effort
    return typeof effort === 'string' && EFFORTS.has(effort) ? effort : undefined
  }
  return undefined
}

// The permission mode in force now, when it is one `--permission-mode`
// takes. What is left out starts the new process in the mode its first
// launch named: a host that serves no mode (undefined) quietly, a value that
// cannot be passed on or a read that fails with a line saying so.
export async function modeNow($: EngineInterface): Promise<string | undefined> {
  try {
    const { value } = await $.state.get(MODE)
    if (value === undefined) return undefined
    if (typeof value === 'string' && MODES.has(value)) return value
    $.ui.log(`this session's permission mode (${JSON.stringify(value)}) is not one to pass on; the move keeps the mode it was started in.`)
  } catch (error) {
    $.ui.log(`could not read this session's permission mode (${describeError(error)}); the move keeps the mode it was started in.`)
  }
  return undefined
}

// The model the session runs on, and the effort of its last main-loop
// request. What cannot be read is left out, reported, and the new process
// starts with Claude Code's own setting for it.
export async function keptNow($: EngineInterface): Promise<Kept> {
  let model: string | undefined
  try {
    const value: unknown = await $.session.model()
    model = typeof value === 'string' && MODEL.test(value) ? value : undefined
    if (model === undefined) $.ui.log(`this session's model (${JSON.stringify(value)}) is not one to pass on; the move keeps Claude Code's setting.`)
  } catch (error) {
    $.ui.log(`could not read this session's model (${describeError(error)}); the move keeps Claude Code's setting.`)
  }
  const ctx = await context($)
  if (ctx === undefined) return { model, effort: undefined }
  const { exitCode, stdout, stderr } = await runOnTranscript(
    $,
    ctx.shared,
    await $.session.id(),
    `grep -h '"type":"api-request"' "$f" | grep -E '${MAIN_SOURCE_PATTERN}' | tail -n 1`,
  )
  if (exitCode !== 0) {
    $.ui.log(`could not read this session's effort (${stderr.trim()}); the move keeps Claude Code's setting.`)
    return { model, effort: undefined }
  }
  return { model, effort: effortIn(stdout) }
}

// Writes what the move to `target` keeps beside `switchFile`, for cca or
// cca-stream to read with the switch request. Never rejects: a move that
// cannot keep them still moves, on Claude Code's own settings, and says so.
export async function writeKept($: EngineInterface, switchFile: string, target: string, sessionId: string): Promise<void> {
  try {
    const kept = { ...(await keptNow($)), mode: await modeNow($) }
    await writeAtomic($, keptFile(switchFile), formatKept(kept) + formatOwn(await ownArgs($, target, sessionId)))
  } catch (error) {
    $.ui.log(`could not keep this session's model, effort and permission mode for the move, or give the conversation to ${target} (${describeError(error)}); Claude Code may ask to change login or copy it.`)
  }
}

// Where a conversation's model and effort are remembered between processes.
export function rememberedFile(root: string, sessionId: string): string {
  return `${root}/models/${sessionId}`
}

// Records what the session runs on, for cca to start the conversation with
// when it is reopened (bin/cca, remember). A model picked in a session lives
// as long as its process, and a new process starts on the settings' model:
// VS Code restarted, and every session it reopened came back on another
// model (2026-11-19). Called at each turn's end, when the turn's request is
// the transcript's last; `last` is what this process last wrote, and the
// text now on record is returned. What cannot be read keeps its recorded
// value. Never rejects: keptNow reports what it could not read.
export async function remember($: EngineInterface, root: string, last: string | undefined): Promise<string | undefined> {
  try {
    const now = await keptNow($)
    const file = rememberedFile(root, await $.session.id())
    const recorded = last ?? (await readRemembered($, file))
    const text = formatKept({ model: now.model ?? valueIn(recorded, 'model'), effort: now.effort ?? valueIn(recorded, 'effort') })
    if (text === '' || text === recorded) return recorded
    await run($, ['mkdir', '-p', `${root}/models`])
    await writeAtomic($, file, text)
    return text
  } catch (error) {
    $.ui.log(`could not record this session's model and effort (${describeError(error)}); reopened, it starts on Claude Code's setting.`)
    return last
  }
}

async function readRemembered($: EngineInterface, file: string): Promise<string> {
  return (await $.fs.exists(file)) ? await $.fs.read(file) : ''
}

function valueIn(text: string, name: 'model' | 'effort'): string | undefined {
  const line = text.split('\n').find(entry => entry.startsWith(`${name} `))
  return line?.slice(name.length + 1)
}
