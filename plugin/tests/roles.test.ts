// Sessions find each other by their job: a title and a line each keeps (roles.ts).
import { describe, expect, test } from 'claude-code/testing'
import { MAX_LINE, MAX_TITLE, roleFile, rolesTable, routeByTitle, startReminder, titleProblem, TOOL_NAME, type Role } from '../hooks/roles'
import type { RunningEntry } from '../hooks/survey'
import { HOME, ROOT, SESSION, START, TERMINAL, world } from './world'

const SHARED = `${HOME}/.claude-shared`
const MODEL = { kind: 'model' as const }
const NOW = Date.parse('2026-12-11T12:00:00Z')
const HOUR = 3_600_000

function entry(pid: number, extra: Partial<RunningEntry> = {}): RunningEntry {
  return {
    pid, sessionId: `s-${pid}`, cwd: '/Users/me/work/shop', name: `name ${pid}`, active: true,
    entrypoint: 'cli', startedAt: NOW - 3 * HOUR, idleSince: undefined, socket: `/tmp/cc-socks/${pid}.sock`, ...extra,
  }
}
const role = (title: string, line = 'doing a thing', extra: Partial<Role> = {}): Role => ({ title, line, titleBy: 'session', at: NOW - HOUR, ...extra })

// A running session as Claude Code lists it, with its socket, and its role file.
function running(w: ReturnType<typeof world>, pid: number, name: string, held?: Role): void {
  w.files.set(`${SHARED}/sessions/${pid}.json`, JSON.stringify({ pid, sessionId: `s-${pid}`, cwd: '/x', name, messagingSocketPath: `/tmp/cc-socks/${pid}.sock` }))
  w.running.add(String(pid))
  if (held !== undefined) w.files.set(roleFile(ROOT, `s-${pid}`), JSON.stringify(held))
}

describe('a title', () => {
  test('is refused empty, too long, or spelled as an address Claude Code reads itself', () => {
    expect(titleProblem('')).toBeDefined()
    expect(titleProblem('x'.repeat(MAX_TITLE + 1))).toContain(`at most ${MAX_TITLE}`)
    expect(titleProblem('uds:/tmp/x.sock')).toBeDefined()
    expect(titleProblem('bridge:abc')).toBeDefined()
    expect(titleProblem('main')).toBeDefined()
    expect(titleProblem('Quality Control')).toBeUndefined()
  })
})

describe('a send by title', () => {
  const roles = new Map([['s-2', role('Quality Control')], ['s-3', role('Lecture writer')]])
  const live = [entry(1), entry(2), entry(3)]

  test('goes to the socket of the one session that holds it, whatever its case and spacing', () => {
    expect(routeByTitle('quality  control', live, roles, new Set(), 's-1')).toEqual({ to: 'uds:/tmp/cc-socks/2.sock' })
  })

  test('is left alone when Claude Code knows the name itself, or it is an address', () => {
    expect(routeByTitle('Quality Control', live, roles, new Set(['Quality Control']), 's-1')).toEqual({ next: true })
    expect(routeByTitle('uds:/tmp/cc-socks/9.sock', live, roles, new Set(), 's-1')).toEqual({ next: true })
    expect(routeByTitle('main', live, roles, new Set(), 's-1')).toEqual({ next: true })
  })

  test('is left alone when no running session holds the title, so Claude Code answers as usual', () => {
    expect(routeByTitle('Planner', live, roles, new Set(), 's-1')).toEqual({ next: true })
    expect(routeByTitle('Quality Control', [entry(1), entry(3)], roles, new Set(), 's-1')).toEqual({ next: true })
  })

  test('never reaches the sending session itself', () => {
    expect(routeByTitle('Quality Control', live, roles, new Set(), 's-2')).toEqual({ next: true })
  })

  test('is refused, naming both, when two running sessions hold the title', () => {
    const twice = new Map([...roles, ['s-3', role('quality control')]])
    const way = routeByTitle('Quality Control', live, twice, new Set(), 's-1')
    expect('refuse' in way && way.refuse).toContain('name 2 (uds:/tmp/cc-socks/2.sock), name 3 (uds:/tmp/cc-socks/3.sock)')
  })

  test('a ref Claude Code appends to a name is read past', () => {
    expect(routeByTitle('Quality Control [07cd55]', live, roles, new Set(), 's-1')).toEqual({ to: 'uds:/tmp/cc-socks/2.sock' })
  })
})

describe('the table after ListAgents', () => {
  test('names every running session, titled first, with its line, state and how old the line is', () => {
    const roles = new Map([['s-2', role('Quality Control', 'reviews the lecture series')]])
    const table = rolesTable([entry(1, { idleSince: NOW - HOUR }), entry(2)], roles, 's-1', NOW)
    const [, first, second] = table.split('\n')
    expect(first).toBe('  "Quality Control" · name name 2 · shop · busy — reviews the lecture series (1h 0m ago)')
    expect(second).toBe('  (no title) · name name 1 · shop · idle [this session]')
  })

  test('marks a title two sessions hold, so a sender uses a name', () => {
    const roles = new Map([['s-1', role('QC')], ['s-2', role('qc')]])
    expect(rolesTable([entry(1), entry(2)], roles, 's-9', NOW).split('title held twice').length - 1).toBe(2)
  })
})

describe('the reminder at each start', () => {
  test('asks a session with no title to set one, and one with a title to check it', () => {
    expect(startReminder(undefined)).toContain('call describe_session')
    expect(startReminder(role('QC', 'reviews'))).toContain('title is "QC", and its line: reviews')
  })
})

// The session's own describe_session call, as the model makes it.
const describe_ = ($: { tool: { call: (input: never) => Promise<unknown> } }, title: string, line: string) =>
  $.tool.call({ tool: TOOL_NAME, title, line } as never) as Promise<{ text?: string; deny?: string; result?: unknown }>
const held = (w: ReturnType<typeof world>) => JSON.parse(w.files.get(roleFile(ROOT, SESSION)) ?? 'null') as Role | null
const account = ($: { command: { run: (input: never) => Promise<unknown> } }, args: string) =>
  $.command.run({ command: 'account', args } as never).then(answer => (answer as { text: string }).text)

describe('describing the session', () => {
  test('offers the tool at the start, in the prompt rather than behind a search', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    expect(w.tools.get('describe_session')).toMatchObject({ isDeferred: false })
  })

  test('keeps the title and line in a private file for this conversation, so a restart or a move keeps them', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const said = await describe_($, ' Quality   Control ', 'reviews lectures')
    expect(said.text).toContain('This session is "Quality Control": reviews lectures')
    // What the model reads: a registered tool's result is text, as the engine requires.
    expect(said.result).toBe(said.text)
    expect(held(w)).toMatchObject({ title: 'Quality Control', line: 'reviews lectures', titleBy: 'session' })
    expect(w.modes).toContain(`mkdir -p -m 700 ${ROOT}/roles`)
    expect(w.modes).toContain(`chmod 600 ${roleFile(ROOT, SESSION)}`)
  })

  test('refuses a bad title or a missing or overlong line, and sets nothing', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    expect((await describe_($, 'main', 'x')).text).toMatch(/^Not set\./)
    expect((await describe_($, 'QC', '')).text).toMatch(/^Not set\./)
    expect((await describe_($, 'QC', 'x'.repeat(MAX_LINE + 1))).text).toMatch(/^Not set\./)
    expect(held(w)).toBeNull()
  })

  test('leaves a title the person set, and sets the line', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    w.files.set(roleFile(ROOT, SESSION), JSON.stringify(role('Quality Control', 'old', { titleBy: 'person' })))
    expect((await describe_($, 'Saratoga budget', 'set a budget')).text).toContain('titled this session "Quality Control", so that stays')
    expect(held(w)).toMatchObject({ title: 'Quality Control', line: 'set a budget', titleBy: 'person' })
  })

  test('warns when another running session holds the same title', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, 700, 'Other', role('QC'))
    expect((await describe_($, 'qc', 'x')).text).toContain('Other also holds "qc"')
  })

  test("a subagent cannot describe the session", async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const answer = await $.tool.call({ tool: TOOL_NAME, title: 'QC', line: 'x', agentId: 'a1' } as never)
    expect(answer.deny).toContain('not a subagent')
    expect(held(w)).toBeNull()
  })
})

describe('/account title', () => {
  test('sets a title the session keeps, with spaces, shows it, and off hands it back', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    expect(await account($, 'title')).toContain('no title')
    expect(await account($, 'title Quality Control')).toContain('This session is "Quality Control" now')
    expect(held(w)).toMatchObject({ title: 'Quality Control', titleBy: 'person' })
    expect(await account($, 'title')).toContain('"Quality Control" (set by you)')
    expect(await account($, 'title off')).toContain('may change its title "Quality Control" itself again')
    expect(held(w)).toMatchObject({ titleBy: 'session' })
  })

  test('refuses an address form as a title', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    expect(await account($, 'title uds:/tmp/x.sock')).toContain('address form')
    expect(held(w)).toBeNull()
  })
})

describe('the hooks', () => {
  test('ListAgents is followed by the table, and its own answer is kept', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, 700, 'Other', role('QC', 'reviews'))
    w.results.set('ListAgents', 'the engine listing')
    const answer = await $.tool.call({ tool: 'ListAgents' } as never)
    expect(answer.result).toBe('the engine listing')
    expect((answer.context ?? []).join('\n')).toContain('"QC" · name Other · x · busy — reviews')
  })

  test('a send to a title goes to that session, and a send to a known name is untouched', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, 700, 'Saratoga unlimited usage', role('Quality Control'))
    await $.session.send({ to: 'Quality Control', text: 'review please', origin: MODEL })
    await $.session.send({ to: 'Saratoga unlimited usage', text: 'by name', origin: MODEL })
    expect(w.sent).toEqual([
      { to: 'uds:/tmp/cc-socks/700.sock', text: 'review please' },
      { to: 'Saratoga unlimited usage', text: 'by name' },
    ])
  })

  test('a send to a title two sessions hold is refused and delivers nothing', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, 700, 'A', role('QC'))
    running(w, 701, 'B', role('QC'))
    const sent = await $.session.send({ to: 'QC', text: 'x', origin: MODEL })
    expect(sent.isDelivered).toBe(false)
    expect(w.sent).toEqual([])
  })
})
