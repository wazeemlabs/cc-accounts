// What each session does, so sessions find each other by their job (0.46.0).
//
// Claude Code names a session from its first prompt unless a person renames
// it, so a session that changes jobs keeps a name about its first one, and a
// peer looking for "Quality Control" finds nothing by that name. Each session
// now keeps a short title (two to five words) and one line on its current
// work, set by the session itself through the describe_session tool, or the
// title by its person with /account title. The session is reminded at each
// start: to set them when it has none, and to check them when it has.
//
// ListAgents is followed by a table of every running session: its title, its
// registry name, project, state, and its line. A message sent to a title
// reaches the one running session that holds it: the send is readdressed to
// that session's socket. A name Claude Code itself knows (a session's
// registry name, an agent of this session) is never readdressed, and a title
// two sessions hold is refused with both named.
//
// The files sit in <root>/roles (mode 700), one per conversation,
// <session>.json, so a title survives a restart, a move to another account
// and a resume. A file untouched for ROLE_DAYS is removed.
import type { EngineInterface, On } from 'claude-code'
import { context, describeError, run, type Context } from './context'
import { projectName } from './priorities'
import { ensurePrivateDir, readJson, writePrivate } from './private'
import { span } from './sessions'
import { sessionList, type RunningEntry } from './survey'

export const ROLE_DAYS = 30
export const MAX_TITLE = 40
export const MAX_LINE = 200
export const TOOL = 'describe_session'
export const TOOL_NAME = `mcp__cc-accounts__${TOOL}`

// `titleBy`: who set the title; a person's is kept until the person changes it.
export type Role = { title: string; line: string; titleBy: 'session' | 'person'; at: number }

const dirOf = (root: string) => `${root}/roles`
export const roleFile = (root: string, sessionId: string) => `${dirOf(root)}/${sessionId}.json`

// One line, its spaces collapsed.
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

// A title a send can use as an address: words, not an address form Claude
// Code reads itself. Undefined when it is fine, else why not.
export function titleProblem(title: string): string | undefined {
  if (title === '') return 'A title needs a word or more.'
  if (title.length > MAX_TITLE) return `A title is at most ${MAX_TITLE} characters; this one is ${title.length}.`
  if (/^(uds|bridge):/i.test(title) || title.toLowerCase() === 'main') return `"${title}" is an address form Claude Code reads itself; choose words.`
  return undefined
}

// Titles match whatever their case and spacing.
export const sameTitle = (a: string, b: string) => oneLine(a).toLowerCase() === oneLine(b).toLowerCase()

export async function readRole($: EngineInterface, root: string, sessionId: string): Promise<Role | undefined> {
  const found = await readJson<Partial<Role> | undefined>($, roleFile(root, sessionId), undefined)
  if (found === undefined || typeof found.title !== 'string' || typeof found.line !== 'string') return undefined
  return { title: found.title, line: found.line, titleBy: found.titleBy === 'person' ? 'person' : 'session', at: typeof found.at === 'number' ? found.at : 0 }
}

async function writeRole($: EngineInterface, root: string, sessionId: string, role: Role): Promise<void> {
  await ensurePrivateDir($, dirOf(root))
  await writePrivate($, roleFile(root, sessionId), role)
}

// The other running sessions that hold `title`.
function holders(title: string, roles: ReadonlyMap<string, Role>, running: readonly RunningEntry[], self: string): RunningEntry[] {
  return running.filter(entry => entry.sessionId !== self && roles.has(entry.sessionId) && sameTitle(roles.get(entry.sessionId)!.title, title))
}

// The session's own describe_session call: the title (unless its person set
// one) and the line, with a warning when another running session holds the
// title too.
export async function describeSelf(
  $: EngineInterface,
  ctx: Context,
  sessionId: string,
  input: { title?: unknown; line?: unknown },
): Promise<string> {
  const title = typeof input.title === 'string' ? oneLine(input.title) : ''
  const line = typeof input.line === 'string' ? oneLine(input.line) : ''
  const problem = titleProblem(title)
  if (problem !== undefined) return `Not set. ${problem}`
  if (line === '') return 'Not set. Give one line on what this session is doing.'
  if (line.length > MAX_LINE) return `Not set. The line is at most ${MAX_LINE} characters; this one is ${line.length}.`
  const was = await readRole($, ctx.root, sessionId)
  const kept = was?.titleBy === 'person' ? was.title : undefined
  const role: Role = { title: kept ?? title, line, titleBy: kept === undefined ? 'session' : 'person', at: await $.clock.now() }
  await writeRole($, ctx.root, sessionId, role)
  const others = holders(role.title, await readRoles($, ctx), (await sessionList($, ctx)).running, sessionId)
  return [
    kept === undefined || sameTitle(kept, title)
      ? `This session is "${role.title}": ${line}`
      : `Your person titled this session "${kept}", so that stays; the line is set: ${line}`,
    others.length === 0
      ? `Other sessions can send to "${role.title}" and it reaches this one.`
      : `${others.map(entry => entry.name || entry.sessionId.slice(0, 8)).join(', ')} also hold${others.length === 1 ? 's' : ''} ` +
        `"${role.title}", so a send to that title is refused until one changes; choose a title of your own.`,
  ].join(' ')
}

// /account title: the person's title for this session, kept whatever the
// session sets; `off` hands the title back to the session.
export async function titleCommand($: EngineInterface, ctx: Context, sessionId: string, text: string): Promise<string> {
  const was = await readRole($, ctx.root, sessionId)
  const now = await $.clock.now()
  if (text.trim() === '') {
    if (was === undefined) return 'This session has no title. Give it one with /account title <title>.'
    return `This session is "${was.title}" (set by ${was.titleBy === 'person' ? 'you' : 'the session'}): ${was.line || 'no line yet.'}`
  }
  if (text.trim().toLowerCase() === 'off') {
    if (was === undefined) return 'This session has no title.'
    await writeRole($, ctx.root, sessionId, { ...was, titleBy: 'session', at: now })
    return `The session may change its title "${was.title}" itself again.`
  }
  const title = oneLine(text)
  const problem = titleProblem(title)
  if (problem !== undefined) return problem
  await writeRole($, ctx.root, sessionId, { title, line: was?.line ?? '', titleBy: 'person', at: now })
  const others = holders(title, await readRoles($, ctx), (await sessionList($, ctx)).running, sessionId)
  const clash = others.length === 0
    ? ''
    : ` ${others.map(entry => entry.name || entry.sessionId.slice(0, 8)).join(', ')} hold${others.length === 1 ? 's' : ''} it too, so a send to it is refused until one changes.`
  return `This session is "${title}" now, and keeps it whatever it sets itself. Other sessions reach it by that title.${clash}`
}

// Every conversation's role file, by session id.
export async function readRoles($: EngineInterface, ctx: Context): Promise<Map<string, Role>> {
  const roles = new Map<string, Role>()
  const dir = dirOf(ctx.root)
  if (!(await $.fs.exists(dir))) return roles
  for (const entry of await $.fs.list(dir)) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    const sessionId = entry.name.slice(0, -'.json'.length)
    const role = await readRole($, ctx.root, sessionId)
    if (role !== undefined) roles.set(sessionId, role)
  }
  return roles
}

// The table ListAgents is followed by: every running session, titled ones first.
export function rolesTable(running: readonly RunningEntry[], roles: ReadonlyMap<string, Role>, self: string, now: number): string {
  const rows = [...running].sort((a, b) => Number(roles.has(b.sessionId)) - Number(roles.has(a.sessionId)) || a.name.localeCompare(b.name))
  // How many running sessions hold each title, by its spelling for comparing.
  const key = (title: string) => oneLine(title).toLowerCase()
  const counts = new Map<string, number>()
  for (const entry of running) {
    const role = roles.get(entry.sessionId)
    if (role !== undefined) counts.set(key(role.title), (counts.get(key(role.title)) ?? 0) + 1)
  }
  const lines = rows.map(entry => {
    const role = roles.get(entry.sessionId)
    const state = entry.idleSince === undefined ? 'busy' : 'idle'
    const head = [
      role === undefined ? '(no title)' : `"${role.title}"`,
      `name ${entry.name || entry.sessionId.slice(0, 8)}`,
      entry.cwd === '' ? '' : projectName(entry.cwd),
      state,
    ].filter(cell => cell !== '').join(' · ')
    const notes = [
      entry.sessionId === self ? 'this session' : '',
      role !== undefined && (counts.get(key(role.title)) ?? 0) > 1 ? 'title held twice: send by name' : '',
    ].filter(note => note !== '')
    const said = role === undefined || role.line === '' ? '' : ` — ${role.line} (${span(Math.max(0, now - role.at))} ago)`
    return `  ${head}${notes.length === 0 ? '' : ` [${notes.join('; ')}]`}${said}`
  })
  return [
    'cc-accounts: what each session on this machine does, by its title and its own line. A SendMessage to a title ' +
      'reaches the one session that holds it; use its name where a title is held twice or there is none.',
    ...lines,
  ].join('\n')
}

// Where a send to `to` goes: as addressed (`next`), to a titled session's
// socket, or refused. `known`: names Claude Code resolves itself (registry
// names, this session's agents), which are never readdressed.
export function routeByTitle(
  to: string,
  running: readonly RunningEntry[],
  roles: ReadonlyMap<string, Role>,
  known: ReadonlySet<string>,
  self: string,
): { next: true } | { to: string } | { refuse: string } {
  const bare = to.replace(/\s+\[[0-9a-f]+\]$/, '')
  if (/^(uds|bridge):/.test(to) || known.has(bare) || titleProblem(oneLine(bare)) !== undefined) return { next: true }
  const found = holders(bare, roles, running, self).filter(entry => entry.socket !== '')
  if (found.length === 0) return { next: true }
  if (found.length > 1) {
    return {
      refuse: `${found.length} sessions hold the title "${oneLine(bare)}": ` +
        `${found.map(entry => `${entry.name || entry.sessionId.slice(0, 8)} (uds:${entry.socket})`).join(', ')}. Send to one by its address.`,
    }
  }
  return { to: `uds:${found[0]!.socket}` }
}

// The reminder each start adds: set a title and line, or check them.
export function startReminder(role: Role | undefined): string {
  if (role === undefined) {
    return `cc-accounts: other sessions find this one by a short title. Once you know your job here, call ${TOOL} with a ` +
      'title of two to five words for your role and one line on what you are doing; call it again when that changes.'
  }
  return `cc-accounts: this session's title is "${role.title}", and its line: ${role.line || '(none)'}. ` +
    `If your job has changed, call ${TOOL} to say so; other sessions read it in ListAgents and send by the title.`
}

// Removes role files untouched for ROLE_DAYS: their conversations ended long ago.
export async function pruneRoles($: EngineInterface, root: string): Promise<void> {
  const dir = dirOf(root)
  if (!(await $.fs.exists(dir))) return
  const now = await $.clock.now()
  for (const entry of await $.fs.list(dir)) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    const stat = await $.fs.stat(`${dir}/${entry.name}`).catch(() => undefined)
    if (stat !== undefined && now - stat.mtimeMs > ROLE_DAYS * 86_400_000) await run($, ['rm', '-f', `${dir}/${entry.name}`])
  }
}

// At each start (register.ts): the describe_session tool is offered, and
// role files of conversations long ended are removed. Neither failing stops
// the start; each is said.
export async function startRoles($: EngineInterface, ctx: Context | undefined): Promise<void> {
  try {
    await $.tool.register({
      name: TOOL,
      title: 'Describe this session',
      description:
        'Set the short title other sessions find this session by (two to five words for its role, such as "Quality Control" ' +
        'or "Lecture writer"), and one line on what it is doing now. ListAgents shows both to every session, and a ' +
        'SendMessage to the title reaches this session. Call it once you know your job, and again when it changes.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: `Two to five words for this session's role, at most ${MAX_TITLE} characters.` },
          line: { type: 'string', description: `One line on what this session is doing now, at most ${MAX_LINE} characters.` },
        },
        required: ['title', 'line'],
      },
      isDeferred: false,
    })
  } catch (error) {
    $.ui.log(`could not offer the describe_session tool (${describeError(error)}).`)
  }
  if (ctx === undefined) return
  await pruneRoles($, ctx.root).catch((error: unknown) => {
    $.ui.log(`could not remove old session titles (${describeError(error)}).`, { to: 'debug' })
  })
}

export function registerRoles(on: On): void {
  on('classic.SessionStart', async ($, e, next) => {
    const result = await next(e)
    const ctx = await context($)
    if (ctx === undefined) return result
    const reminder = startReminder(await readRole($, ctx.root, await $.session.id()))
    return { ...result, additionalContext: [...(result.additionalContext ?? []), reminder] }
  }).catch(async ($, e, next) => {
    $.ui.log(`could not remind this session of its title (${describeError(next.error)}).`, { to: 'debug' })
    return next(e)
  })

  // Served at tool.call, so describing the session asks no permission: it
  // writes only this conversation's own role file.
  on('tool.call', { tool: TOOL_NAME }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main conversation describes the session, not a subagent.' }
    const ctx = await context($)
    if (ctx === undefined) return { deny: 'No accounts set up: run `cca init <name>` in a terminal.' }
    const text = await describeSelf($, ctx, await $.session.id(), e as unknown as { title?: unknown; line?: unknown })
    // A registered tool's result is its text (or content blocks), never an object.
    return { result: text as never, text }
  }).catch(($, _e, next) => ({ deny: `cc-accounts: the session could not be described (${describeError(next.error)}).` }))

  on('tool.call', { tool: 'ListAgents' }, async ($, e, next) => {
    const answer = await next(e)
    if (answer.deny !== undefined || answer.isError === true) return answer
    const ctx = await context($)
    if (ctx === undefined) return answer
    const running = (await sessionList($, ctx)).running
    if (running.length === 0) return answer
    const table = rolesTable(running, await readRoles($, ctx), await $.session.id(), await $.clock.now())
    return { ...answer, context: [...(answer.context ?? []), table] }
  }).catch(async ($, e, next) => {
    $.ui.log(`could not add the sessions' titles to ListAgents (${describeError(next.error)}).`, { to: 'debug' })
    return next(e)
  })
}

// Where a send by name goes: as addressed, to the session that holds that
// title, or refused (inbox.ts's session.send hook asks, for every send that
// is not to a socket). A failure to read the titles sends it as addressed.
export async function titleRoute($: EngineInterface, to: string): Promise<ReturnType<typeof routeByTitle>> {
  try {
    const ctx = await context($)
    if (ctx === undefined || /^(uds|bridge):/.test(to)) return { next: true }
    const running = (await sessionList($, ctx)).running
    const known = new Set<string>([
      ...running.map(entry => entry.name).filter(name => name !== ''),
      ...(await $.agent.list()).flatMap(agent => [agent.name, agent.id].filter((value): value is string => typeof value === 'string')),
    ])
    return routeByTitle(to, running, await readRoles($, ctx), known, await $.session.id())
  } catch (error) {
    $.ui.log(`could not check the sessions' titles for a send (${describeError(error)}); sent as addressed.`, { to: 'debug' })
    return { next: true }
  }
}
