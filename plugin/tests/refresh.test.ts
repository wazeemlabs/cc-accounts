// A session restarts in place after each compaction, to give back the memory
// its process holds, only where nothing would be lost (refresh.ts).
import { describe, expect, test } from 'claude-code/testing'
import { SETTLE_MS, megabytes } from '../hooks/refresh'
import { SESSION, SHELL, START, SWITCH, TERMINAL, endTurn, startTurn, turn, world } from './world'

const SAME_ACCOUNT = `1 ${SESSION}\n`
// What a compaction runs over: one message is enough here.
const messages = [{ role: 'user' as const, text: 'go', toolUses: [] }]

describe('a session restarts after its compaction', () => {
  test('one inside a turn restarts it on its own account once the turn ends, with nothing for the reopened session to answer', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const turnId = await startTurn($)
    await $.session.compact({ trigger: 'auto', messages })
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    await endTurn($, w, turnId, [])
    await w.clock.advance(0)
    expect(w.files.get(SWITCH)).toBe(SAME_ACCOUNT)
    expect(w.ran).toEqual(['exit'])
  })

  test('an automatic one with no turn counted yet, as a prompt is sent, waits for the turn that prompt starts to end', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await $.session.compact({ trigger: 'auto', messages })
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.ran).toEqual(['exit'])
  })

  test('a /compact between turns restarts it at once', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    expect(w.files.get(SWITCH)).toBe(SAME_ACCOUNT)
    expect(w.ran).toEqual(['exit'])
  })

  test('background work holds it until a turn ends with none', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const turnId = await startTurn($)
    await $.session.compact({ trigger: 'auto', messages })
    await endTurn($, w, turnId, [SHELL])
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: background work is running.')
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.ran).toEqual(['exit'])
  })

  test('a scheduled prompt, which lives in the process alone, holds it', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const turnId = await startTurn($)
    await $.session.compact({ trigger: 'auto', messages })
    w.results.set('CronList', { jobs: [{ id: 'c0', cron: '*/5 * * * *', humanSchedule: 'every 5 minutes', prompt: '/loop check', recurring: true }] })
    await endTurn($, w, turnId, [])
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: a scheduled prompt waits.')
  })

  test('scheduled prompts that cannot be listed hold it too', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    w.denied.set('CronList', 'not here')
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: the scheduled prompts could not be listed (not here).')
  })

  const quiet = [
    ['CCA_REFRESH=off', { ...TERMINAL, CCA_REFRESH: 'off' }, { trigger: 'manual' as const, messages }],
    ["a subagent's compaction", TERMINAL, { trigger: 'auto' as const, messages, agentId: 'a1' }],
    ['a compaction computed ahead', TERMINAL, { trigger: 'precompute' as const, messages }],
    ['a process cca did not start', { CLAUDE_ACCOUNT: '1' }, { trigger: 'manual' as const, messages }],
    ['a -p run', TERMINAL, { trigger: 'manual' as const, messages }],
  ] as const
  for (const [name, env, input] of quiet) {
    test(`${name}: no restart`, async ($, on) => {
      const w = world(on, env)
      await $.session.start(name === 'a -p run' ? { ...START, surface: null, isInteractive: false } : START)
      await $.session.compact(input)
      await w.clock.advance(0)
      await turn($, w, [])
      await w.clock.advance(0)
      expect(w.ran).toEqual([])
      expect(w.files.has(SWITCH)).toBe(false)
    })
  }
})

describe('the reopened session', () => {
  const NOTE = `refresh:${SESSION}`

  test('the restarting process leaves its footprint and draft for the one that reopens', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    w.memory.bytes = 670 * 2 ** 20
    w.draft.text = 'half a thought'
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    expect(w.ran).toEqual(['exit'])
    expect(w.store.get(NOTE)).toEqual({ before: 670 * 2 ** 20, draft: 'half a thought', at: w.clock.now() })
  })

  test('a new process gets the draft back and, once settled, says what the restart freed', async ($, on) => {
    const w = world(on, TERMINAL)
    w.store.set(NOTE, { before: 670 * 2 ** 20, draft: 'half a thought', at: w.clock.now() })
    w.memory.bytes = 150 * 2 ** 20
    await $.session.start(START)
    expect(w.draft.text).toBe('half a thought')
    expect(w.store.has(NOTE)).toBe(false)
    await w.clock.advance(SETTLE_MS)
    expect(w.logs).toContain('restarted after compaction to free memory: 670 MB → 150 MB.')
  })

  test('with a footprint unreadable either side, it says so without figures', async ($, on) => {
    const w = world(on, TERMINAL)
    w.store.set(NOTE, { before: undefined, draft: '', at: w.clock.now() })
    await $.session.start(START)
    expect(w.draft.text).toBe('')
    await w.clock.advance(SETTLE_MS)
    expect(w.logs).toContain('restarted after compaction to free memory.')
  })

  test('a note over two minutes old, from a restart whose exit failed, is dropped unsaid', async ($, on) => {
    const w = world(on, TERMINAL)
    w.store.set(NOTE, { before: 1, draft: 'stale', at: w.clock.now() - 2 * 60_000 - 1 })
    await $.session.start(START)
    await w.clock.advance(SETTLE_MS)
    expect(w.draft.text).toBe('')
    expect(w.store.has(NOTE)).toBe(false)
    expect(w.logs.some(line => line.startsWith('restarted'))).toBe(false)
  })
})

test('megabytes round to whole ones', () => {
  expect([0, 1.4 * 2 ** 20, 670.6 * 2 ** 20].map(megabytes)).toEqual(['0 MB', '1 MB', '671 MB'])
})

