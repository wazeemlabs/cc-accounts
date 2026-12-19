import { describe, expect, test } from 'claude-code/testing'
import { HANDED_OVER } from '../hooks/own'
import { HOME, ROOT, SESSION, START, TERMINAL, startTurn, world } from './world'

const LOADED = { skip: 'loaded by the test engine' }
const OTHER = '7d1e0c2a-2222-4333-8444-a55566667777'
const ownArgs = (config: string, session: string) =>
  ['--projects', `${HOME}/.claude-shared/projects`, '--lock', `${ROOT}/prune.lock`, '--config', config, '--session', session]

describe('a conversation resumed in a running session is given to its account', () => {
  test("/resume gives the conversation to the session's account before Claude Code loads it", async ($, on) => {
    const w = world(on, { ...TERMINAL, CLAUDE_ACCOUNT: '2' })
    await $.session.start(START)
    expect(await $.session.load({ id: OTHER })).toEqual(LOADED)
    expect(w.owns.argv).toHaveLength(1)
    const [python, script, ...rest] = w.owns.argv[0]!
    expect(python).toBe('python3')
    expect(script!.endsWith('/hooks/own.py')).toBe(true)
    expect(rest).toEqual(ownArgs(`${HOME}/.claude-two/.claude.json`, OTHER))
    expect(w.owns.atLoad).toEqual([1])
  })

  test("the first account's login is read from ~/.claude.json", async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await $.session.load({ id: OTHER })
    expect(w.owns.argv[0]!.slice(2)).toEqual(ownArgs(`${HOME}/.claude.json`, OTHER))
  })

  test('a new conversation, a rewind and a load of the running one give nothing away', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await $.session.load({})
    await $.session.load({ id: SESSION, messages: [] })
    await $.session.load({ id: SESSION })
    expect(w.owns.argv).toEqual([])
    expect(w.owns.atLoad).toEqual([0, 0, 0])
  })

  test('a session cca did not start leaves the conversation to Claude Code', async ($, on) => {
    const w = world(on, {})
    w.files.delete(`${ROOT}/accounts.tsv`)
    await $.session.start(START)
    expect(await $.session.load({ id: OTHER })).toEqual(LOADED)
    expect(w.owns.argv).toEqual([])
  })

  test('a hand-over that fails says why and the conversation still loads', async ($, on) => {
    const w = world(on, TERMINAL)
    w.owns.fail = 'could not lock prune.lock\n'
    await $.session.start(START)
    expect(await $.session.load({ id: OTHER })).toEqual(LOADED)
    expect(w.logs).toContain(
      `could not give conversation ${OTHER} to account 1 (could not lock prune.lock); Claude Code may ask to change login or copy it.`,
    )
  })
})

// `/resume <id>` and the picker read the conversation, its owner included,
// before they raise session.load, and the load writes that owner back: a load
// own.py changed the file under cannot go through (2026-12-19, 2.1.353).
describe('a conversation the hand-over changed opens on a load of its own', () => {
  test('the load that read the old owner is vetoed, and the conversation loads again once the session is idle', async ($, on) => {
    const w = world(on, TERMINAL)
    w.owns.foreign.add(OTHER)
    await $.session.start(START)
    expect(await $.session.load({ id: OTHER })).toEqual({ skip: HANDED_OVER })
    expect(w.owns.loaded).toEqual([])
    await w.clock.advance(0)
    expect(w.owns.loaded).toEqual([OTHER])
    // The plugin's own load skips its own hook (re-entry): own.py ran once.
    expect(w.owns.argv).toHaveLength(1)
    // The test engine answers every load { skip }, which the reload reports;
    // nothing else is said.
    expect(w.logs.filter(line => !line.includes(`(${LOADED.skip})`))).toEqual([])
  })

  test('while the command that asked holds the session busy, the load waits for it to go idle', async ($, on) => {
    const w = world(on, TERMINAL)
    w.owns.foreign.add(OTHER)
    await $.session.start(START)
    w.activity.status = 'busy'
    await $.session.load({ id: OTHER })
    await w.clock.advance(0)
    expect(w.owns.loaded).toEqual([])
    w.activity.status = 'idle'
    await $.session.state({ status: 'idle' })
    await w.clock.advance(0)
    expect(w.owns.loaded).toEqual([OTHER])
  })

  test('two ways to idle at once load it once', async ($, on) => {
    const w = world(on, TERMINAL)
    w.owns.foreign.add(OTHER)
    await $.session.start(START)
    await $.session.load({ id: OTHER })
    await $.session.state({ status: 'idle' })
    await w.clock.advance(0)
    await $.session.state({ status: 'idle' })
    await w.clock.advance(0)
    expect(w.owns.loaded).toEqual([OTHER])
  })

  test('a turn started before then is not swapped away; the person is told how to open it', async ($, on) => {
    const w = world(on, TERMINAL)
    w.owns.foreign.add(OTHER)
    await $.session.start(START)
    w.activity.status = 'busy'
    await $.session.load({ id: OTHER })
    await startTurn($)
    w.activity.status = 'idle'
    await $.session.state({ status: 'idle' })
    await w.clock.advance(0)
    expect(w.owns.loaded).toEqual([])
    expect(w.logs).toContain(`conversation ${OTHER} was given to this account; run /resume ${OTHER} to open it.`)
  })

  test('a load the engine refuses is said, with how to open it', async ($, on) => {
    const w = world(on, TERMINAL)
    w.owns.foreign.add(OTHER)
    await $.session.start(START)
    await $.session.load({ id: OTHER })
    w.owns.refuse = 'a turn, a dialog or another machine holds the conversation'
    await w.clock.advance(0)
    const said = w.logs.find(line => line.startsWith(`conversation ${OTHER} was given to this account but did not open (`))
    expect(said).toBeDefined()
    expect(said!.endsWith(`. Run /resume ${OTHER} to open it.`)).toBe(true)
  })
})
