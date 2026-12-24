// The record of the conversations on screen, which `cca reopen` reads (open.ts).
import { describe, expect, test } from 'claude-code/testing'
import { openFile, parseSelf } from '../hooks/open'
import { HOME, ROOT, SELF, SESSION, START, STARTED, STREAM, TERMINAL, endTurn, run, startTurn, turn, world } from './world'

const FILE = openFile(ROOT, SESSION)
const GHOSTTY = { ...TERMINAL, TERM_PROGRAM: 'ghostty' }
const OTHER = '1a2b3c4d-1111-4222-8333-944455556666'
const end = (reason: 'prompt_input_exit' | 'logout' | 'clear' | 'resume' | 'other', sessionId = SESSION) =>
  ({ reason, sessionId, resume: { id: sessionId } }) as never

type World = ReturnType<typeof world>
const record = (w: World, file = FILE) => {
  const text = w.files.get(file)
  return text === undefined ? undefined : (JSON.parse(text) as Record<string, unknown>)
}

describe('a session in a terminal', () => {
  test('is on record from its start, with what reopening it takes', async ($, on) => {
    const w = world(on, GHOSTTY)
    w.files.set(`${HOME}/.claude-shared/sessions/${SELF}.json`, JSON.stringify({ pid: Number(SELF), name: 'Case reader' }))
    w.state.set('engine.mode', 'auto')
    await $.session.start(START)
    expect(record(w)).toEqual({
      sessionId: SESSION, pid: Number(SELF), ...STARTED, cwd: '/work', term: 'ghostty', name: 'Case reader', mode: 'auto', working: false, cca: Number(TERMINAL.CCA_PID), at: w.clock.now(),
    })
  })

  test('is recorded again at a turn end, in the mode and folder it has then', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start(START)
    w.state.set('engine.mode', 'plan')
    w.where.root = '/moved'
    await turn($, w, [])
    expect(record(w)?.mode).toBe('plan')
    expect(record(w)?.cwd).toBe('/moved')
  })

  test('asks Ghostty where the tabs are, and no other terminal', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start(START)
    expect(w.ran).toContain('open_sessions.py')
  })

  test('of another terminal is on record without a place', async ($, on) => {
    const w = world(on, { ...TERMINAL, TERM_PROGRAM: 'iTerm.app' })
    await $.session.start(START)
    expect(record(w)?.term).toBe('iTerm.app')
    expect(w.ran).not.toContain('open_sessions.py')
  })

  test('is marked working while a turn runs, and not once it ended, Esc included', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start(START)
    const first = await startTurn($)
    expect(record(w)?.working).toBe(true)
    // No Stop hook runs for a turn the person stopped.
    await endTurn($, w, first)
    expect(record(w)?.working).toBe(false)
    await startTurn($)
    await $.session.end(end('other'))
    expect(record(w)?.working).toBe(true)
    expect(record(w)?.closedAt).toBe(w.clock.now())
  })

  test('reopened and closed again before a turn is still the one that was cut off', async ($, on) => {
    const w = world(on, GHOSTTY)
    w.files.set(FILE, JSON.stringify({ sessionId: SESSION, pid: 999, started: STARTED.started, working: true, closedAt: 1 }))
    await $.session.start(START)
    expect(record(w)).toMatchObject({ pid: Number(SELF), working: true })
    expect(record(w)?.closedAt).toBeUndefined()
    expect(w.ran).toContain('open_sessions.py')
    await turn($, w, [])
    expect(record(w)?.working).toBe(false)
  })

  test('is not marked working by a reload that starts as its turn ends', async ($, on) => {
    const w = world(on, GHOSTTY)
    w.files.set(FILE, JSON.stringify({ sessionId: SESSION, pid: Number(SELF), ...STARTED, working: true }))
    w.state.set('cc-accounts.switching', { pending: null, tasks: [], turn: true, answered: null, stranded: null, strandedNote: null })
    await $.session.start(START)
    expect(record(w)?.working).toBe(false)
  })

  for (const reason of ['prompt_input_exit', 'logout', 'clear', 'resume'] as const) {
    test(`is off the record once left (${reason})`, async ($, on) => {
      const w = world(on, GHOSTTY)
      await $.session.start(START)
      await $.session.end(end(reason))
      expect(record(w)).toBeUndefined()
    })
  }

  test('stays on record, with the time, when its window closes', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start(START)
    const before = record(w)
    await w.clock.advance(5000)
    await $.session.end(end('other'))
    expect(record(w)).toEqual({ ...before, closedAt: w.clock.now() })
  })

  test('that was left is not recorded again by a turn that ends after it', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start(START)
    await $.session.end(end('prompt_input_exit'))
    await turn($, w, [])
    expect(record(w)).toBeUndefined()
  })

  test('that took the place of another (/resume, /clear) is recorded at its first change of state', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start(START)
    await $.session.end(end('resume'))
    w.screen.session = OTHER
    await $.session.state({ status: 'idle' } as never)
    expect(record(w)).toBeUndefined()
    expect(record(w, openFile(ROOT, OTHER))?.sessionId).toBe(OTHER)
    // And the first again, picked back.
    await $.session.end(end('resume', OTHER))
    w.screen.session = SESSION
    await $.session.state({ status: 'idle' } as never)
    expect(record(w, openFile(ROOT, OTHER))).toBeUndefined()
    expect(record(w)?.sessionId).toBe(SESSION)
  })

  for (const reason of ['prompt_input_exit', 'other'] as const) {
    test(`leaves alone the record another tab has made of the conversation since (${reason})`, async ($, on) => {
      const w = world(on, GHOSTTY)
      await $.session.start(START)
      const theirs = `${JSON.stringify({ ...record(w), pid: 777 })}\n`
      w.files.set(FILE, theirs)
      await $.session.end(end(reason))
      expect(w.files.get(FILE)).toBe(theirs)
    })
  }

  test('is the only one its tab has on record, though the end of the one before was not heard', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start(START)
    w.screen.session = OTHER
    await turn($, w, [])
    expect(record(w)).toBeUndefined()
    expect(record(w, openFile(ROOT, OTHER))).toBeDefined()
  })

  test('picked again in the tab it was in is on record again', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start(START)
    await $.session.end(end('resume'))
    await $.session.state({ status: 'idle' } as never)
    expect(record(w)).toBeDefined()
  })

  test('whose record cannot be written goes on', async ($, on) => {
    const w = world(on, GHOSTTY)
    w.failWrites.add(`${ROOT}/open/`)
    await $.session.start(START)
    expect(w.debug.some(line => line.includes('could not record this session as open'))).toBe(true)
    await turn($, w, [])
    expect(record(w)).toBeUndefined()
  })
})

describe('a session that is not put on record', () => {
  test('VS Code reopens its own', async ($, on) => {
    const w = world(on, STREAM)
    await $.session.start(START)
    await turn($, w, [])
    expect(record(w)).toBeUndefined()
  })

  test('a print run has no screen', async ($, on) => {
    const w = world(on, GHOSTTY)
    await $.session.start({ ...START, isInteractive: false })
    expect(record(w)).toBeUndefined()
  })

  test('a claude started inside a session inherits its variables, not its tab', async ($, on) => {
    const w = world(on, { ...GHOSTTY, CCA_PID: '999' })
    await $.session.start(START)
    expect(record(w)).toBeUndefined()
  })
})

test('/account close takes the session it closes off the record', async ($, on) => {
  const w = world(on, GHOSTTY)
  w.files.set(`${HOME}/.claude-shared/sessions/20.json`, JSON.stringify({ pid: 20, sessionId: OTHER, cwd: '/x', name: 'Old', status: 'idle', statusUpdatedAt: 0 }))
  w.running.add('20')
  w.others.set('20', 1)
  w.files.set(openFile(ROOT, OTHER), '{}')
  await $.session.start(START)
  await $.command.run(run('close Old'))
  await w.clock.advance(5000)
  expect(w.files.has(openFile(ROOT, OTHER))).toBe(false)
  expect(record(w)).toBeDefined()
})

test("ps's line gives the terminal and the start time, and nothing else is one", () => {
  expect(parseSelf('ttys003  Wed Dec 23 18:51:36 2026    \n')).toEqual(STARTED)
  expect(parseSelf('??       Thu Jan  1 00:00:00 2026')).toEqual({ tty: '??', started: 'Thu Jan 1 00:00:00 2026' })
  expect(parseSelf('')).toBeUndefined()
  expect(parseSelf('500')).toBeUndefined()
})
