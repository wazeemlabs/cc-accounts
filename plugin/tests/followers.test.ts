// A switch does not wait for a shell that only follows a cca job: the job
// runs under its own supervisor, so the switch keeps it and the reopened
// conversation follows it again (switching.ts, jobs.ts).
import { describe, expect, test, type Engine } from 'claude-code/testing'
import { apiError, SESSION, SHELL, START, SUPERVISED, SWITCH, TASKS, TERMINAL, endTurn, run, startTurn, taskNote, turn, world } from './world'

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
  w.files.set(`${dir}/pid`, '4242\n')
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

  test('a job whose folder went as it ended does not stop a switch, and the reopened conversation is told where its output is', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await follow($, w)
    w.files.delete(`${DIR}/pid`)
    await $.command.run(run('2 now'))
    await w.clock.advance(0)
    expect(w.logs.filter(line => line.includes('failed'))).toEqual([])
    expect(w.ran.at(-1)).toBe('exit')
    expect(w.files.has(`${DIR}/keep`)).toBe(false)
    expect(w.files.get(SWITCH)).not.toContain('cca job attach')
  })

  test('an unforced switch names a job that ended meanwhile with its output, not as one to attach to', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await follow($, w)
    w.files.delete(`${DIR}/pid`)
    await $.command.run(run('2'))
    await w.clock.advance(0)
    expect(w.ran.at(-1)).toBe('exit')
    expect(w.files.get(SWITCH)).toContain(`shell "gate run", which has ended (its output is in ${OUT})`)
    expect(w.files.get(SWITCH)).not.toContain('cca job attach')
  })
})

describe('a switch that cannot end the process', () => {
  test('takes the keep off the jobs it kept, so stopping one later stops its work again', async ($, on) => {
    const w = world(on, SUPERVISED, Infinity)
    await $.session.start(START)
    await follow($, w)
    await $.command.run(run('2'))
    await w.clock.advance(0)
    expect(w.files.has(`${DIR}/keep`)).toBe(true)
    await w.clock.advance(10000)
    expect(w.logs.join('\n')).toContain('could not end this session')
    expect(w.files.has(`${DIR}/keep`)).toBe(false)
  })

  test('in a terminal, where the followers were stopped first, leaves the jobs running', async ($, on) => {
    const w = world(on, TERMINAL)
    w.exit.fails = true
    await $.session.start(START)
    await follow($, w)
    await $.command.run(run('2'))
    await w.clock.advance(0)
    expect(w.ran).toEqual(['TaskStop b7', 'exit'])
    expect(w.files.has(`${DIR}/keep`)).toBe(true)
  })
})

// A turn that starts `npm test` in the background and is then cut by an API
// error, so no Stop hook lists what still runs.
async function cutTurn($: Engine, w: W, during: () => Promise<void> | void): Promise<void> {
  w.results.set('Bash', { backgroundTaskId: 'b1', stdout: '', stderr: '', interrupted: false })
  const turnId = await startTurn($)
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'npm test', run_in_background: true } as never)
  await during()
  w.transcript.tail += apiError('rate_limit')
  await endTurn($, w, turnId)
}

describe('background work that ended in a turn no Stop hook closed', () => {
  for (const status of ['completed', 'failed', 'stopped', 'killed']) {
    test(`a task whose end the transcript records as ${status} no longer holds a switch`, async ($, on) => {
      const w = world(on, TERMINAL)
      await $.session.start(START)
      await cutTurn($, w, () => { w.transcript.tail += taskNote('b1', status) })
      const { text } = await $.command.run(run('2'))
      expect(text).not.toContain('queued')
      await w.clock.advance(0)
      expect(w.ran).toEqual(['exit'])
      expect(w.files.get(SWITCH)).not.toContain('npm test')
    })
  }

  test('a task Claude stopped, which sends no notification, no longer holds a switch', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await cutTurn($, w, async () => {
      w.results.set('TaskStop', { message: 'Successfully stopped task: b1 (npm test)', task_id: 'b1', task_type: 'local_bash' })
      await $.tool.call({ tool: 'TaskStop', task_id: 'b1' } as never)
    })
    const { text } = await $.command.run(run('2'))
    expect(text).not.toContain('queued')
  })

  test('a TaskStop that was refused leaves the task holding the switch', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await cutTurn($, w, async () => {
      w.errors.add('TaskStop')
      await $.tool.call({ tool: 'TaskStop', task_id: 'b1' } as never)
    })
    const { text } = await $.command.run(run('2'))
    expect(text).toContain('queued: waiting for 1 background task (shell "npm test")')
  })

  test('an event without an end, another task\'s end and a prompt that quotes one leave the task holding the switch', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await cutTurn($, w, () => {
      const quoted = { type: 'queue-operation', operation: 'enqueue', content: `why this? ${JSON.parse(taskNote('b1', 'completed')).content}` }
      w.transcript.tail += taskNote('b1', undefined) + taskNote('b11', 'completed') + `${JSON.stringify(quoted)}\n`
    })
    const { text } = await $.command.run(run('2'))
    expect(text).toContain('queued: waiting for 1 background task (shell "npm test")')
  })

  test('a transcript that cannot be read is told of, and the task holds the switch as before', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await cutTurn($, w, () => {})
    w.transcript.tail = null
    const { text } = await $.command.run(run('2'))
    expect(text).toContain('queued: waiting for 1 background task (shell "npm test")')
    expect(w.logs.join('\n')).toContain('could not read which background work has ended')
  })
})
