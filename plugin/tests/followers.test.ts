// A switch does not wait for a shell that only follows a cca job: the job
// runs under its own supervisor, so the switch keeps it and the reopened
// conversation follows it again (switching.ts, jobs.ts).
import { describe, expect, test, type Engine } from 'claude-code/testing'
import { SESSION, SHELL, START, SUPERVISED, SWITCH, TASKS, TERMINAL, endTurn, run, startTurn, turn, world } from './world'

const JOB = '20261222-1-ab12'
const DIR = `/Users/me/.claude-shared/accounts/jobs/${JOB}`
const OUT = `${TASKS}/b7.output`
const FOLLOWER = { id: 'b7', type: 'shell', description: 'gate run' }
const ATTACH = `shell "gate run", whose work still runs as cca job ${JOB} (follow it again with a background Bash call of \`cca job attach ${JOB}\`)`

type W = ReturnType<typeof world>
// The conversation starts a background shell whose output names a cca job
// in `dir`.
async function follow($: Engine, w: W, dir = DIR): Promise<void> {
  w.results.set('Bash', { backgroundTaskId: 'b7', backgroundOutputPath: OUT, stdout: '', stderr: '', interrupted: false })
  const turnId = await startTurn($)
  await $.tool.call({ tool: 'Bash', command: 'scripts/gate.sh x', description: 'gate run', run_in_background: true } as never)
  w.files.set(OUT, `cca job ${JOB} ${dir}\ntests running\n`)
  await endTurn($, w, turnId, [FOLLOWER])
}

describe('a switch and the cca jobs the session follows', () => {
  test('a switch nothing forced does not wait for a job\'s follower: it keeps the job, stops the follower and tells the reopened conversation to attach', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await follow($, w)
    const { text } = await $.command.run(run('2'))
    expect(text).not.toContain('queued')
    expect(text).toContain('keeping 1 cca job running to follow again')
    await w.clock.advance(0)
    expect(w.files.get(`${DIR}/keep`)).toBe('')
    expect(w.ran).toEqual(['TaskStop b7', 'exit'])
    expect(w.files.get(SWITCH)).toContain(`2 ${SESSION}\n`)
    expect(w.files.get(SWITCH)).toContain(ATTACH)
  })

  test('a follower beside other work still waits for that work, then goes without waiting for the job', async ($, on) => {
    const w = world(on, SUPERVISED)
    await $.session.start(START)
    await follow($, w)
    await turn($, w, [FOLLOWER, SHELL])
    const { text } = await $.command.run(run('2'))
    expect(text).toContain('Switch to 2 queued: waiting for 1 background task (shell "npm test") to end.')
    await w.clock.advance(0)
    expect(w.files.has(`${DIR}/keep`)).toBe(false)
    await turn($, w, [FOLLOWER])
    await w.clock.advance(0)
    expect(w.files.get(`${DIR}/keep`)).toBe('')
    expect(w.files.get(SWITCH)).toContain(ATTACH)
  })

  test('a job that cannot be kept holds a switch nothing forced, and its follower is not stopped', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const dir = `/locked/jobs/${JOB}`
    w.failWrites.add('/locked/')
    await follow($, w, dir)
    await $.command.run(run('2'))
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.logs.some(line => line.includes(`the switch to 2 waits: could not keep cca job ${JOB}`))).toBe(true)
  })
})
