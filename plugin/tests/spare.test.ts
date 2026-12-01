import { describe, expect, test } from 'claude-code/testing'
import { parseAsk } from '../hooks/accounts'
import { describeSpare, formatSpares, parseCap, parseSpares, spareFile } from '../hooks/spare'
import { chooseTarget, fullWindow, POLICY, readingOf, soonerTarget, spareTarget, startAccount, type Candidate } from '../hooks/usage'
import { BY_SESSION, ROOT, START, SUPERVISED, SWITCH, limits, request, run, saved, signInThree, turn, world } from './world'

const NOW = Date.parse('2026-12-01T00:00:00Z')
const HOUR = 3_600_000
const iso = (at: number) => new Date(at).toISOString()

// An account with these windows; its week resets `weekIn` hours from now.
function candidate(name: string, fiveHour: number, week: number, weekIn = 72, extra: Partial<Candidate> = {}): Candidate {
  const reading = readingOf(name, NOW, [
    { kind: 'five_hour', percentUsed: fiveHour, resetsAt: iso(NOW + 2 * HOUR) },
    { kind: 'seven_day', percentUsed: week, resetsAt: iso(NOW + weekIn * HOUR) },
  ])
  return { name, reading, load: 0, units: 1, ...extra }
}

const spares = (value: Record<string, { cap?: number }>) => `${JSON.stringify(value)}\n`

describe('the spare settings', () => {
  test('a cap is a percentage of the week above 0 and below 100, with or without the sign', () => {
    expect(parseCap('50')).toBe(50)
    expect(parseCap('40%')).toBe(40)
    expect(parseCap('12.5')).toBe(12.5)
    for (const bad of ['0', '100', '101', '-5', 'half', '', '%', '.5', '5%%', '1e1']) expect(parseCap(bad)).toBe(undefined)
  })

  test('the file round-trips, and anything but account names with an optional cap in range is refused', () => {
    const set = new Map([['levoro', { cap: 50 }], ['cto', {}]])
    expect(parseSpares(formatSpares(set))).toEqual(set)
    expect(parseSpares('{}')).toEqual(new Map())
    for (const bad of ['[]', 'null', '{"a": 1}', '{"a": {"cap": 0}}', '{"a": {"cap": 100}}', '{"a": {"cap": "50"}}', '{"": {}}', '{"a":']) {
      expect(parseSpares(bad)).toBe(undefined)
    }
  })

  test('an account is described as spare, with its cap when it has one', () => {
    expect(describeSpare(undefined)).toBe('')
    expect(describeSpare({})).toBe('spare')
    expect(describeSpare({ cap: 50 })).toBe('spare, cap 50%')
  })

  test('/account spare takes an account and a cap or off, and nothing more', () => {
    expect(parseAsk('spare')).toEqual({ kind: 'spare', name: undefined, cap: undefined })
    expect(parseAsk('spare levoro')).toEqual({ kind: 'spare', name: 'levoro', cap: undefined })
    expect(parseAsk(' spare  levoro 50 ')).toEqual({ kind: 'spare', name: 'levoro', cap: '50' })
    expect(parseAsk('spare levoro off')).toEqual({ kind: 'spare', name: 'levoro', cap: 'off' })
    expect(parseAsk('spare levoro 50 now')).toEqual({ kind: 'help' })
  })
})

describe('a spare account is the last resort', () => {
  test('a move takes an account used as usual over a spare one, though the spare week resets first', () => {
    const options = [candidate('spare', 10, 20, 10, { spare: true }), candidate('usual', 60, 50, 100)]
    expect(chooseTarget('here', options, NOW, POLICY.take)).toBe('usual')
    expect(chooseTarget('here', options, NOW, POLICY.leave)).toBe('usual')
  })

  test('a spare account takes a session only when no other account has room', () => {
    const options = [candidate('spare', 10, 20, 72, { spare: true }), candidate('usual', 80, 50)]
    expect(chooseTarget('here', options, NOW, POLICY.take)).toBe('spare')
    expect(chooseTarget('here', options, NOW, POLICY.leave)).toBe('usual')
  })

  test('a capped account takes no session once its week reaches the cap, whatever the bar', () => {
    const capped = candidate('spare', 10, 50, 72, { spare: true, cap: 50 })
    expect(chooseTarget('here', [capped], NOW, POLICY.take)).toBe(undefined)
    expect(chooseTarget('here', [capped], NOW, POLICY.leave)).toBe(undefined)
    expect(chooseTarget('here', [{ ...capped, reading: candidate('spare', 10, 49.9).reading }], NOW, POLICY.leave)).toBe('spare')
  })

  test("a capped account's week is full at the cap, an uncapped one's at the leave line", () => {
    const reading = candidate('a', 10, 60).reading
    expect(fullWindow(reading, NOW)).toBe(undefined)
    expect(fullWindow(reading, NOW, 60)).toBe('seven_day')
    expect(fullWindow(reading, NOW, 61)).toBe(undefined)
  })

  test('a session on a spare account leaves for one with room, and stays while none has room below the take line', () => {
    const here = candidate('spare', 10, 20, 72, { spare: true })
    expect(spareTarget(here, [here, candidate('usual', 30, 40)], NOW)).toBe('usual')
    expect(spareTarget(here, [here, candidate('usual', 75, 40)], NOW)).toBe(undefined)
    expect(spareTarget(here, [here, candidate('other', 10, 10, 72, { spare: true })], NOW)).toBe(undefined)
    // A session on an account used as usual is not moved this way.
    expect(spareTarget(candidate('usual', 10, 20), [candidate('elsewhere', 10, 10)], NOW)).toBe(undefined)
  })

  test("a spare account's week resetting first draws no session to spend it", () => {
    const here = candidate('usual', 10, 20, 100)
    expect(soonerTarget(here, [here, candidate('spare', 10, 20, 10, { spare: true })], NOW)).toBe(undefined)
    expect(soonerTarget(here, [here, candidate('other', 10, 20, 10)], NOW)).toBe('other')
  })

  test('new sessions start off a spare default, and on it only while every other account is full and it is under its cap', () => {
    const usualFull = candidate('usual', 95, 50)
    expect(startAccount('spare', [candidate('spare', 10, 20, 72, { spare: true }), candidate('usual', 10, 50)], NOW)).toBe('usual')
    expect(startAccount('spare', [candidate('spare', 10, 20, 72, { spare: true, cap: 50 }), usualFull], NOW)).toBe('spare')
    expect(startAccount('spare', [candidate('spare', 10, 60, 72, { spare: true, cap: 50 }), usualFull], NOW)).toBe('usual')
    // A default used as usual stays the fallback when every account is full.
    expect(startAccount('usual', [candidate('spare', 10, 60, 72, { spare: true, cap: 50 }), usualFull], NOW)).toBe('usual')
  })
})

// The session runs on account 1; account 2 is signed in, account 3 only after signInThree.
describe('sessions keep off a spare account', () => {
  const SOON = '1970-01-03T00:00:00Z'

  test('a session on a spare account moves to one with room at the end of its turn, and says why', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.files.set(spareFile(ROOT), spares({ 1: {} }))
    await $.session.start(START)
    limits(w, 10, 20)
    saved(w, '2', 10, 20)
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.get(SWITCH)).toBe(request())
    expect(w.logs.at(-1)).toBe('cc-accounts: 1 is kept spare and 2 has room; moving this conversation to 2.')
  })

  test('a session on a spare account stays while no other account has room below the take line', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.files.set(spareFile(ROOT), spares({ 1: {} }))
    await $.session.start(START)
    limits(w, 10, 20)
    saved(w, '2', 75, 20)
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.has(SWITCH)).toBe(false)
    expect(w.files.get(BY_SESSION)).toBe('1\n')
  })

  test('a session leaves a capped account at its cap, and says the cap is why', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.files.set(spareFile(ROOT), spares({ 1: { cap: 50 } }))
    await $.session.start(START)
    limits(w, 10, 55)
    saved(w, '2', 10, 20)
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.get(BY_SESSION)).toBe('2\n')
    expect(w.logs.at(-1)).toBe(
      "cc-accounts: 1's 5-hour window is at 10% and its weekly window at 55%, at its 50% cap; moving this conversation to 2.",
    )
  })

  test('a session leaving a full account goes to one used as usual before a spare one whose week resets first', async ($, on) => {
    const w = world(on, SUPERVISED)
    signInThree(w)
    w.files.set(spareFile(ROOT), spares({ 2: {} }))
    await $.session.start(START)
    limits(w, 91, 20)
    saved(w, '2', 10, 20, SOON)
    saved(w, '3', 10, 20)
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.get(BY_SESSION)).toBe('3\n')
  })

  test('a session leaving a full account goes to the spare one when no other has room', async ($, on) => {
    const w = world(on, SUPERVISED)
    signInThree(w)
    w.files.set(spareFile(ROOT), spares({ 2: {} }))
    await $.session.start(START)
    limits(w, 91, 20)
    saved(w, '2', 10, 20)
    saved(w, '3', 95, 20)
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.get(BY_SESSION)).toBe('2\n')
  })

  test('a spare account past its cap takes no session, even with every other account full', async ($, on) => {
    const w = world(on, SUPERVISED)
    signInThree(w)
    w.files.set(spareFile(ROOT), spares({ 2: { cap: 50 } }))
    await $.session.start(START)
    limits(w, 91, 20)
    saved(w, '2', 10, 60)
    saved(w, '3', 95, 20)
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.has(SWITCH)).toBe(false)
    expect(w.logs).toContain(
      "cc-accounts: 1's 5-hour window is at 91% and its weekly window at 20%, and no other account has room to move to.",
    )
  })

  test('with nothing pressing, a spare week resetting first draws no session', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.files.set(spareFile(ROOT), spares({ 2: {} }))
    await $.session.start(START)
    limits(w, 10, 20)
    saved(w, '2', 10, 50, SOON)
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.has(SWITCH)).toBe(false)
  })

  test('new sessions start off a spare default', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.files.set(spareFile(ROOT), spares({ 1: {} }))
    await $.session.start(START)
    limits(w, 10, 20)
    saved(w, '2', 40, 50)
    await turn($, w, [])
    expect(w.files.get(`${ROOT}/start`)).toBe('2\n')
  })

  test('a spare file that cannot be read keeps no account spare, and says so', async ($, on) => {
    const w = world(on, SUPERVISED)
    w.files.set(spareFile(ROOT), '{"1": true}')
    await $.session.start(START)
    limits(w, 10, 20)
    saved(w, '2', 10, 20)
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.has(SWITCH)).toBe(false)
    expect(w.logs).toContain(`cc-accounts: ${spareFile(ROOT)} is not a spare file; no account is kept spare.`)
  })
})

describe('/account spare', () => {
  test('keeps an account spare with a cap, lists it, and uses it as usual again with off', async ($, on) => {
    const w = world(on, SUPERVISED)
    await $.session.start(START)
    saved(w, '2', 95, 20)
    const set = await $.command.run(run('spare 1 50%'))
    expect(w.files.get(spareFile(ROOT))).toBe(`${JSON.stringify({ 1: { cap: 50 } }, null, 2)}\n`)
    expect(set.text).toContain('1 is kept spare.')
    expect(set.text).toContain('Once its week reaches 50%')
    // Account 2 is full, so new sessions still start on 1.
    expect(set.text).toContain('new sessions still start on 1')
    const listed = await $.command.run(run('spare'))
    expect(listed.text).toContain('  1           cap 50% of its week')
    expect((await $.command.run(run(''))).text).toContain('spare, cap 50%')
    const off = await $.command.run(run('spare 1 off'))
    expect(off.text).toBe('1 is used as usual again.')
    expect(w.files.get(spareFile(ROOT))).toBe('{}\n')
    expect((await $.command.run(run('spare'))).text).toBe('No account is kept spare. Keep one spare with /account spare <name> [<cap %>].')
  })

  test('moves where new sessions start at once', async ($, on) => {
    const w = world(on, SUPERVISED)
    await $.session.start(START)
    saved(w, '2', 10, 20)
    limits(w, 10, 20)
    await turn($, w, [])
    expect(w.files.get(`${ROOT}/start`)).toBe('1\n')
    const { text } = await $.command.run(run('spare 1'))
    expect(text).not.toContain('still start')
    expect(w.files.get(`${ROOT}/start`)).toBe('2\n')
  })

  test('refuses an unknown account or a cap out of range, and changes nothing', async ($, on) => {
    const w = world(on, SUPERVISED)
    await $.session.start(START)
    expect((await $.command.run(run('spare 9'))).text).toBe('No account named 9. Accounts: 1, 2, 3.')
    expect((await $.command.run(run('spare 1 100'))).text).toBe(
      'A cap is a percentage of the week above 0 and below 100, such as 50; off uses the account as usual again.',
    )
    expect(w.files.has(spareFile(ROOT))).toBe(false)
  })
})
