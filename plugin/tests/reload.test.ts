// A hot reload of the plugin (CLAUDE_CODE_PLUGIN_DIR_WATCH=1) runs register
// and session.start again in the same process. What the switching state
// must keep across it is saved in $.state; the test kit holds $.state for the
// test, so a value set before session.start stands as one an earlier load
// left.
import { describe, expect, test } from 'claude-code/testing'
import { parseSaved, save, type SavedSwitch } from '../hooks/saved'
import { newState } from '../hooks/switching'
import { BY_SESSION, RECORD, SELF, SHELL, START, SUPERVISED, SWITCH, run, turn, world } from './world'

const SIGINT = ['kill', '-INT', SELF]

const saved = (over: Partial<SavedSwitch> = {}): SavedSwitch => ({
  pending: null, tasks: [], turn: false, answered: null, stranded: null, strandedNote: null, ...over,
})

describe('what a reload keeps', () => {
  test('a queued switch and the work it waits for are saved for the session', async ($, on) => {
    const w = world(on, SUPERVISED)
    await $.session.start(START)
    await turn($, w, [SHELL])
    const { text } = await $.command.run(run('2'))
    expect(text).toMatch(/^Switch to 2 queued/)
    const value = w.state.get('cc-accounts.switching') as SavedSwitch | undefined
    expect(value?.pending).toEqual({ target: '2', force: false, from: '1', by: 'person' })
    expect(value?.tasks).toEqual([SHELL])
  })

  test('a load that finds a queued switch keeps the conversation on its target and carries it out', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.state.set('cc-accounts.switching', saved({ pending: { target: '2', force: false, from: '1' } }))
    w.files.set(BY_SESSION, '2\n')
    await $.session.start(START)
    expect(w.files.get(BY_SESSION)).toBe('2\n')
    expect(w.statuses.at(-1)).toBe('account 1, moving to 2')
    await w.clock.advance(0)
    expect(w.files.get(SWITCH)?.split('\n')[0]).toMatch(/^2 /)
    expect(w.killed).toEqual([SIGINT])
  })

  test('a load that finds background work still waits for it before /account switches', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.state.set('cc-accounts.switching', saved({ tasks: [SHELL] }))
    await $.session.start(START)
    const { text } = await $.command.run(run('2'))
    expect(text).toMatch(/^Switch to 2 queued: waiting for 1 background task \(shell "npm test"\)/)
    await w.clock.advance(0)
    expect(w.killed).toEqual([])
  })

  test('a load that starts as the turn ends waits for no turn, whatever the last load had saved', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.state.set('cc-accounts.switching', saved({ turn: true }))
    await $.session.start(START)
    const { text } = await $.command.run(run('2'))
    expect(text).toMatch(/^Switching to 2/)
  })

  test('a load while a turn runs waits for it, until the session is idle', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.state.set('cc-accounts.switching', saved({ turn: true }))
    w.activity.status = 'busy'
    await $.session.start(START)
    expect((await $.command.run(run('2'))).text).toMatch(/^Switch to 2 queued: waiting for this turn/)
    await $.session.state({ status: 'idle' } as never)
    expect((await $.command.run(run('2'))).text).toMatch(/^Switching to 2/)
  })

  test('what a plugin that counted turns saved is kept, but for its count', async ($, on) => {
    const w = world(on, SUPERVISED)
    const { turn: _turn, ...older } = saved({ tasks: [SHELL] })
    w.state.set('cc-accounts.switching', { ...older, turns: 3 })
    w.activity.status = 'busy'
    await $.session.start(START)
    const { text } = await $.command.run(run('2'))
    expect(text).toMatch(/^Switch to 2 queued: waiting for 1 background task/)
  })

  test("a turn's end is saved before anything else is done about it", async ($, on) => {
    const w = world(on, SUPERVISED)
    await $.session.start(START)
    await turn($, w, [])
    expect(w.atTurnEnd).toEqual([false])
  })

  test('a load in a process that already pruned at its start does not prune every transcript again', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.state.set('cc-accounts.switching', saved())
    await $.session.start(START)
    expect(w.prunes.argv).toEqual([])
  })

  test('a new process finds nothing saved and starts afresh', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.files.set(RECORD, JSON.stringify({ tasks: [SHELL] }))
    await $.session.start(START)
    const { text } = await $.command.run(run('2'))
    expect(text).toMatch(/^Switching to 2/)
  })

  test('a save the host refuses is reported to the debug log and never rejects', async () => {
    // It runs after a tool call has gone through, where a rejection would run
    // the hook's fallback, and the tool, again.
    const logged: string[] = []
    const refusing = {
      state: { set: () => Promise.reject(new Error('store full')) },
      ui: { log: (text: string, options?: { to?: string }) => { if (options?.to === 'debug') logged.push(text) } },
    }
    await save(refusing as never, newState())
    expect(logged).toEqual(["could not save this session's switching state for a reload (store full)."])
  })

  test('a saved value of another shape is dropped, not trusted', () => {
    expect(parseSaved(saved())).toEqual(saved())
    expect(parseSaved(undefined)).toBe(undefined)
    expect(parseSaved({ ...saved(), turn: 1 })).toBe(undefined)
    expect(parseSaved({ ...saved(), tasks: [{ id: 'b1' }] })).toBe(undefined)
    expect(parseSaved({ ...saved(), pending: { target: 2, force: false } })).toBe(undefined)
    expect(parseSaved({ ...saved(), pending: { target: '2', force: false, stop: { other: 1 } } })).toBe(undefined)
    expect(parseSaved({ ...saved(), pending: { target: '2', force: false, by: 'someone' } })).toBe(undefined)
  })
})
