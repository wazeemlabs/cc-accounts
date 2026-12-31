// 2027-01-01: a session stopped by its account moved to one of another
// organization, where Claude Code stopped it at "This session belongs to
// another account" and it stayed until a person came.
import { describe, expect, test } from 'claude-code/testing'
import { organizationIn } from '../hooks/accounts'
import { BY_SESSION, HOME, ROOT, START, SUPERVISED, SWITCH, TERMINAL, apiError, endTurn, limits, request, run, saved, signInThree, startTurn, turn, world } from './world'

type World = ReturnType<typeof world>

// Signs account `name` in to organization `org`.
function join(w: World, name: '1' | '2' | '3', org: string): void {
  const file = { 1: `${HOME}/.claude.json`, 2: `${HOME}/.claude-two/.claude.json`, 3: `${HOME}/.claude-three/.claude.json` }[name]
  const record = JSON.parse(w.files.get(file) ?? '{}')
  record.oauthAccount.organizationUuid = org
  w.files.set(file, JSON.stringify(record))
}

async function stop($: Parameters<typeof startTurn>[0], w: World): Promise<void> {
  w.transcript.tail = apiError('rate_limit')
  await endTurn($, w, await startTurn($))
  await w.clock.advance(0)
}

describe('a conversation stays in its organization', () => {
  test('a stopped session goes to an account of its own organization, though one of another has more room', async ($, on) => {
    const w = world(on, SUPERVISED)
    signInThree(w)
    join(w, '1', 'org-a')
    join(w, '2', 'org-b')
    join(w, '3', 'org-a')
    saved(w, '2', 5)
    saved(w, '3', 60)
    await $.session.start(START)
    limits(w, 100)
    await stop($, w)
    expect(w.files.get(BY_SESSION)).toBe('3\n')
  })

  test('with room only in another organization it stays, and names the account and how to go there', async ($, on) => {
    const w = world(on, SUPERVISED)
    join(w, '1', 'org-a')
    join(w, '2', 'org-b')
    saved(w, '2', 5)
    await $.session.start(START)
    limits(w, 100)
    await stop($, w)
    expect(w.files.has(SWITCH)).toBe(false)
    expect(w.files.get(BY_SESSION)).toBe('1\n')
    expect(w.killed).toEqual([])
    expect(w.logs.at(-1)).toContain('no other account of its organization has room to move to. 2 has room, but it is in another organization')
    expect(w.logs.at(-1)).toContain('type /account 2')
  })

  test('a week that resets sooner in another organization draws no session there', async ($, on) => {
    const w = world(on, SUPERVISED)
    join(w, '1', 'org-a')
    join(w, '2', 'org-b')
    saved(w, '2', 10, 20, '1970-01-03T00:00:00Z')
    await $.session.start(START)
    limits(w, 10, 20, '1970-01-06T00:00:00Z')
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.files.has(SWITCH)).toBe(false)
    expect(w.killed).toEqual([])
  })

  test('new conversations still start in any organization', async ($, on) => {
    const w = world(on, SUPERVISED)
    join(w, '1', 'org-a')
    join(w, '2', 'org-b')
    saved(w, '2', 5)
    await $.session.start(START)
    limits(w, 100)
    await stop($, w)
    expect(w.files.get(`${ROOT}/start`)).toBe('2\n')
  })

  test('an organization a login record does not name holds nothing back', async ($, on) => {
    const w = world(on, SUPERVISED)
    join(w, '1', 'org-a')
    await $.session.start(START)
    limits(w, 100)
    await endTurn($, w, await startTurn($))
    await w.clock.advance(0)
    expect(w.files.get(SWITCH)).toBe(request({ stop: { window: 'five_hour' } }))
  })

  test('/account takes a person to another organization, and says Claude Code asks there', async ($, on) => {
    const w = world(on, TERMINAL)
    join(w, '1', 'org-a')
    join(w, '2', 'org-b')
    await $.session.start(START)
    const { text } = await $.command.run(run('2'))
    expect(text).toContain('2 is in another organization: when it opens, Claude Code asks first')
    expect(w.files.get(BY_SESSION)).toBe('2\n')
  })

  test('a login record that is half written names no organization', () => {
    expect(organizationIn('{"oauthAccount":{"organizationUuid":"org-a"}}')).toBe('org-a')
    expect(organizationIn('{"oauthAccount":{"organ')).toBe(undefined)
  })
})
