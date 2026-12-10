// A session's scheduled prompts survive a move or a restart (crons.ts).
import { describe, expect, test } from 'claude-code/testing'
import { cronsFile, nextMinuteCron, restoredText } from '../hooks/crons'
import { ROOT, SESSION, START, SUPERVISED, SWITCH, TERMINAL, run, schedule, world } from './world'

const FILE = cronsFile(ROOT, SESSION)
const LOOP = { schedule: '*/5 * * * *', recurring: true, prompt: 'check CI' }
const REMIND = { schedule: '30 9 11 12 *', recurring: false, prompt: 'read the night report' }
const saved = (w: ReturnType<typeof world>) => JSON.parse(w.files.get(FILE) ?? 'null') as unknown
const held = (w: ReturnType<typeof world>) => w.crons.jobs.map(job => ({ cron: job.cron, prompt: job.prompt, recurring: job.recurring === true }))

describe('a move takes the scheduled prompts off before the exit', () => {
  test('a terminal move deletes each, writes them to a private file, and only then exits, so the exit asks nothing', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    schedule(w, [LOOP, REMIND])
    await $.command.run(run('2'))
    await w.clock.advance(0)
    expect(w.ran).toEqual(['CronDelete c0', 'CronDelete c1', 'exit'])
    expect(w.crons.jobs).toEqual([])
    expect(saved(w)).toEqual([
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true },
      { cron: REMIND.schedule, prompt: REMIND.prompt, recurring: false },
    ])
    expect(w.modes).toContain(`mkdir -p -m 700 ${ROOT}/crons`)
    expect(w.modes).toContain(`chmod 600 ${FILE}`)
    expect(w.files.get(SWITCH)).toBe(`2 ${SESSION}\n`)
  })

  test('a session with none writes no file', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await $.command.run(run('2'))
    await w.clock.advance(0)
    expect(w.files.has(FILE)).toBe(false)
    expect(w.files.get(SWITCH)).toBe(`2 ${SESSION}\n`)
  })

  test('an exit that fails sets them again at once in the process that runs on', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    schedule(w, [LOOP])
    w.exit.fails = true
    await $.command.run(run('2'))
    await w.clock.advance(0)
    expect(held(w)).toEqual([{ cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true }])
    expect(w.files.has(FILE)).toBe(false)
    expect(w.submitted).toEqual([restoredText([{ id: 'n1', schedule: LOOP.schedule, prompt: LOOP.prompt, due: false }])])
  })

  test('a VS Code move that cannot end the process sets them again at once', async ($, on) => {
    const w = world(on, SUPERVISED, Infinity)
    await $.session.start(START)
    schedule(w, [LOOP])
    await $.command.run(run('2'))
    await w.clock.advance(10000)
    expect(held(w)).toEqual([{ cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true }])
    expect(w.files.has(FILE)).toBe(false)
  })
})

describe('the reopened process sets them again before its first turn', () => {
  test('each comes back once, with the same cron, prompt and recurring flag, and only then is the conversation told the new ids', async ($, on) => {
    const w = world(on, TERMINAL)
    w.files.set(FILE, JSON.stringify([
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true },
      { cron: REMIND.schedule, prompt: REMIND.prompt, recurring: false, nextFireAt: w.clock.now() + 3_600_000 },
    ]))
    await $.session.start(START)
    await w.clock.advance(0)
    expect(held(w)).toEqual([
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true },
      { cron: REMIND.schedule, prompt: REMIND.prompt, recurring: false },
    ])
    expect(w.files.has(FILE)).toBe(false)
    expect(w.submitted).toEqual([restoredText([
      { id: 'n1', schedule: LOOP.schedule, prompt: LOOP.prompt, due: false },
      { id: 'n2', schedule: REMIND.schedule, prompt: REMIND.prompt, due: false },
    ])])
  })

  test('a start with nothing to set tells nothing', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await w.clock.advance(0)
    expect(w.submitted).toEqual([])
    expect(w.ran).toEqual([])
  })

  test('after a crash between the delete and the resume, the next start sets them from the file, none twice', async ($, on) => {
    const w = world(on, TERMINAL)
    w.files.set(FILE, JSON.stringify([
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true },
      { cron: '0 * * * *', prompt: 'hourly', recurring: true },
    ]))
    // The first was set again before the crash.
    w.crons.jobs = [{ id: 'k1', cron: LOOP.schedule, humanSchedule: LOOP.schedule, prompt: LOOP.prompt, recurring: true }]
    await $.session.start(START)
    await w.clock.advance(0)
    expect(held(w)).toEqual([
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true },
      { cron: '0 * * * *', prompt: 'hourly', recurring: true },
    ])
    expect(w.files.has(FILE)).toBe(false)
  })

  test('a one-shot that came due while the session was away fires once, in the next minute; a recurring one keeps its schedule', async ($, on) => {
    const w = world(on, TERMINAL)
    const now = w.clock.now()
    w.files.set(FILE, JSON.stringify([
      { cron: REMIND.schedule, prompt: REMIND.prompt, recurring: false, nextFireAt: now - 60_000 },
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true, nextFireAt: now - 60_000 },
    ]))
    await $.session.start(START)
    await w.clock.advance(0)
    const at = new Date(now + 60_000)
    expect(held(w)).toEqual([
      { cron: `${at.getMinutes()} ${at.getHours()} ${at.getDate()} ${at.getMonth() + 1} *`, prompt: REMIND.prompt, recurring: false },
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true },
    ])
    expect(w.submitted.join('\n')).toContain('(came due while the session was away; fires within the minute)')
  })

  test('a one-shot that came due and was set again before a crash is not set a second time', async ($, on) => {
    const w = world(on, TERMINAL)
    const now = w.clock.now()
    w.files.set(FILE, JSON.stringify([{ cron: REMIND.schedule, prompt: REMIND.prompt, recurring: false, nextFireAt: now - 60_000 }]))
    w.crons.jobs = [{ id: 'k1', cron: nextMinuteCron(now - 30_000), humanSchedule: 'soon', prompt: REMIND.prompt, recurring: false }]
    await $.session.start(START)
    await w.clock.advance(0)
    expect(w.crons.jobs.map(job => job.id)).toEqual(['k1'])
    expect(w.files.has(FILE)).toBe(false)
  })

  test("when Claude Code's resume set them all again, none is set twice and nothing is told", async ($, on) => {
    const w = world(on, TERMINAL)
    w.files.set(FILE, JSON.stringify([
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true },
      { cron: REMIND.schedule, prompt: REMIND.prompt, recurring: false, nextFireAt: w.clock.now() + 3_600_000 },
    ]))
    schedule(w, [LOOP, REMIND])
    await $.session.start(START)
    await w.clock.advance(0)
    expect(w.crons.jobs.map(job => job.id)).toEqual(['c0', 'c1'])
    expect(w.submitted).toEqual([])
    expect(w.files.has(FILE)).toBe(false)
  })

  test('a due one-shot the resume no longer lists, beside others it set again, has fired and is not set again', async ($, on) => {
    const w = world(on, TERMINAL)
    w.files.set(FILE, JSON.stringify([
      { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true },
      { cron: REMIND.schedule, prompt: REMIND.prompt, recurring: false, nextFireAt: w.clock.now() - 60_000 },
    ]))
    schedule(w, [LOOP])
    await $.session.start(START)
    await w.clock.advance(0)
    expect(w.crons.jobs.map(job => job.id)).toEqual(['c0'])
    expect(w.submitted).toEqual([])
  })

  test('a CronCreate that fails keeps the rest in the file for the next start, and the follow-up says why', async ($, on) => {
    const w = world(on, TERMINAL)
    w.files.set(FILE, JSON.stringify([{ cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true }]))
    w.denied.set('CronCreate', 'no')
    await $.session.start(START)
    await w.clock.advance(0)
    expect(w.files.has(FILE)).toBe(true)
    expect(w.submitted.join('\n')).toContain("[cc-accounts] This session's scheduled prompts could not be set again after the move (CronCreate was refused: no).")
  })
})

test('a move and its restart: the jobs come back exactly once', async ($, on) => {
  const w = world(on, TERMINAL)
  await $.session.start(START)
  schedule(w, [LOOP])
  await $.command.run(run('2'))
  await w.clock.advance(0)
  // The reopened process, sharing the disk and the scheduler, started twice.
  await $.session.start(START)
  await w.clock.advance(0)
  await $.session.start(START)
  await w.clock.advance(0)
  expect(held(w)).toEqual([{ cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true }])
})

test('the next minute in cron form', () => {
  const now = new Date(2026, 11, 31, 23, 59, 30).getTime()
  expect(nextMinuteCron(now)).toBe('0 0 1 1 *')
})
