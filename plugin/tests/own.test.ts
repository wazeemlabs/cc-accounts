import { describe, expect, test } from 'claude-code/testing'
import { HOME, ROOT, SESSION, START, TERMINAL, world } from './world'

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
