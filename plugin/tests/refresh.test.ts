// A session restarts in place after each compaction, to give back the memory
// its process holds, only where nothing would be lost (refresh.ts).
import { describe, expect, test, type Engine } from 'claude-code/testing'
import { followUpText } from '../hooks/usage'
import { IDLE_SAMPLE_MS, QUIET_MS, cpuSeconds, cpuUsed, onlyWaiting, tree, treeCpu } from '../hooks/passive'
import { SETTLE_MS, megabytes } from '../hooks/refresh'
import { parseHeader } from '../hooks/jobs'
import { SCOUT, SELF, SESSION, SHELL, START, SWITCH, TASKS, TERMINAL, endTurn, startTurn, schedule, turn, world } from './world'

const SAME_ACCOUNT = `1 ${SESSION}\n`
// What a compaction runs over: one message is enough here.
const messages = [{ role: 'user' as const, text: 'go', toolUses: [] }]
// A dev server the conversation started in the background, and its output.
const SERVER_OUT = `${TASKS}/b7.output`
const SERVER = { id: 'b7', type: 'shell', description: 'dev server', output: SERVER_OUT }
const LOG_WATCH = { id: 'm9', type: 'monitor', description: 'until the build log says done' }
// How the Bash tool starts a shell.
const TOOL_BASH = "/opt/homebrew/bin/bash -c source /Users/me/.claude/shell-snapshots/snapshot-bash-1-x.sh 2>/dev/null || true && eval 'x'"
// `ps -axww -o pid=,ppid=,time=,args=` with the shell's process under the
// session's, running `program`, beside processes of Claude Code's own.
const table = (time: string, program = '/usr/bin/tail -f build.log') =>
  `${SELF} 1 0:50.00 claude\n700 ${SELF} 0:00.10 ${TOOL_BASH}\n701 700 ${time} ${program}\n` +
  // Claude Code's own: never judged.
  `702 ${SELF} 0:30.00 /bin/sh -c exec 3<&0; "$@"\n703 702 0:09.00 /usr/bin/git cat-file --batch\n704 ${SELF} 0:00.01 caffeinate -i -t 300\n`
const restartFor = (stopped: string[]) =>
  `${SAME_ACCOUNT}${followUpText({ from: '1', to: '1', stop: undefined, interrupted: false, stopped, restart: true })}\n`

type W = ReturnType<typeof world>
// The conversation starts the dev server in a turn of its own.
async function startServer($: Engine, w: W): Promise<void> {
  w.results.set('Bash', { backgroundTaskId: 'b7', backgroundOutputPath: SERVER_OUT, stdout: '', stderr: '', interrupted: false })
  const turnId = await startTurn($)
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', description: 'dev server', run_in_background: true } as never)
  w.files.set(SERVER_OUT, 'ready on :3000\n')
  await endTurn($, w, turnId, [{ id: 'b7', type: 'shell', description: 'dev server' }])
}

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
    expect(w.debug).toContain('restart after compaction waits: a background shell is working.')
    await turn($, w, [])
    await w.clock.advance(0)
    expect(w.ran).toEqual(['exit'])
  })

  test('a scheduled prompt does not hold it: it is taken off before the exit, which then asks nothing', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    schedule(w, [{ schedule: '*/5 * * * *', recurring: true, prompt: '/loop check' }])
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    expect(w.ran).toEqual(['CronDelete c0', 'exit'])
  })

  const NAVIGATE = { tool: 'mcp__playwright-chrome__browser_navigate', url: 'https://example.com' } as never
  const CLOSE_TAB = { tool: 'mcp__playwright-chrome__browser_tabs', action: 'close' } as never

  test('a page open in a Playwright browser, as a form that waits for a yes, holds it until the last tab is closed', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    let turnId = await startTurn($)
    await $.tool.call(NAVIGATE)
    await $.session.compact({ trigger: 'auto', messages })
    await endTurn($, w, turnId, [])
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: a browser page is open.')
    turnId = await startTurn($)
    w.texts.set('mcp__playwright-chrome__browser_tabs', '### Result\n- 0: (current) [Example](https://example.com)')
    await $.tool.call(CLOSE_TAB)
    await endTurn($, w, turnId, [])
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    turnId = await startTurn($)
    w.texts.set('mcp__playwright-chrome__browser_tabs', '### Result\nNo open tabs. Navigate to a URL to create one.')
    await $.tool.call(CLOSE_TAB)
    await endTurn($, w, turnId, [])
    await w.clock.advance(0)
    expect(w.ran).toEqual(['exit'])
  })

  test('a browser call that failed opened nothing and closed nothing', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    w.errors.add('mcp__playwright-chrome__browser_navigate')
    await $.tool.call(NAVIGATE)
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    expect(w.ran).toEqual(['exit'])
  })

  test('a reload of the plugin still knows the open page', async ($, on) => {
    const w = world(on, TERMINAL)
    w.state.set('cc-accounts.switching', {
      pending: null, tasks: [], turn: false, answered: null, stranded: null, strandedNote: null, pages: ['playwright-chrome'],
    })
    await $.session.start(START)
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: a browser page is open.')
  })

  test('a subagent holds it', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const turnId = await startTurn($)
    await $.session.compact({ trigger: 'auto', messages })
    await endTurn($, w, turnId, [SCOUT])
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: a subagent or workflow is running.')
  })

  test('a watch is stopped before the exit, so /exit has nothing to ask about, and the reopened conversation is asked to start it again', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const turnId = await startTurn($)
    await $.session.compact({ trigger: 'auto', messages })
    await endTurn($, w, turnId, [LOG_WATCH])
    await w.clock.advance(0)
    expect(w.ran).toEqual(['TaskStop m9', 'exit'])
    expect(w.files.get(SWITCH)).toBe(restartFor(['monitor "until the build log says done"']))
  })

  test('a shell quiet for ten minutes, using no CPU and running only a program that waits is stopped before the exit and named to start again', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await startServer($, w)
    w.mtimes.set(SERVER_OUT, w.clock.now())
    await w.clock.advance(QUIET_MS)
    w.cpu.tables.push(table('0:01.00'), table('0:01.05'))
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    await w.clock.advance(IDLE_SAMPLE_MS)
    await w.clock.advance(0)
    expect(w.ran).toEqual(['TaskStop b7', 'exit'])
    expect(w.files.get(SWITCH)).toBe(restartFor(['shell "dev server"']))
    expect(w.files.get(SWITCH)).toContain('This session restarted after its compaction, to free the memory it held.')
  })

  for (const [what, program] of [['a dev server', 'node next dev'], ['a make', '/usr/bin/make ci'], ['work on another machine over ssh', 'ssh box pytest']]) {
    test(`a quiet, idle shell running ${what}, a program that is not one that only waits, holds it`, async ($, on) => {
      const w = world(on, TERMINAL)
      await $.session.start(START)
      await startServer($, w)
      w.mtimes.set(SERVER_OUT, w.clock.now())
      await w.clock.advance(QUIET_MS)
      w.cpu.tables.push(table('0:01.00', program))
      await $.session.compact({ trigger: 'manual', messages })
      await w.clock.advance(0)
      await w.clock.advance(IDLE_SAMPLE_MS)
      await w.clock.advance(0)
      expect(w.ran).toEqual([])
      expect(w.debug).toContain('restart after compaction waits: a background shell is working.')
    })
  }

  test('a shell following a cca job restarts it at once, however recently it wrote: the job is kept, and the reopened conversation told how to follow it again', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await startServer($, w)
    const dir = '/Users/me/.claude-shared/accounts/jobs/20261210-1-ab12'
    w.files.set(SERVER_OUT, `cca job 20261210-1-ab12 ${dir}\nmake ci output\n`)
    w.files.set(`${dir}/pid`, '4242\n')
    w.mtimes.set(SERVER_OUT, w.clock.now())
    w.cpu.tables.push(table('0:00.10', '/usr/bin/perl /Users/me/.local/share/cc-accounts/libexec/cca-job run make ci'))
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    await w.clock.advance(IDLE_SAMPLE_MS)
    await w.clock.advance(0)
    expect(w.files.get(`${dir}/keep`)).toBe('')
    expect(w.ran).toEqual(['TaskStop b7', 'exit'])
    expect(w.files.get(SWITCH)).toContain('shell "dev server", whose work still runs as cca job 20261210-1-ab12 (follow it again with a background Bash call of `cca job attach 20261210-1-ab12`)')
  })

  test('a job that cannot be kept holds the restart, and its follower is not stopped', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await startServer($, w)
    const dir = '/locked/jobs/20261210-1-ab12'
    w.failWrites.add('/locked/')
    w.files.set(SERVER_OUT, `cca job 20261210-1-ab12 ${dir}\n`)
    w.files.set(`${dir}/pid`, '4242\n')
    w.mtimes.set(SERVER_OUT, w.clock.now())
    w.cpu.tables.push(table('0:00.10', '/usr/bin/perl /Users/me/.local/share/cc-accounts/libexec/cca-job run make ci'))
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    await w.clock.advance(IDLE_SAMPLE_MS)
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.logs.some(line => line.includes('could not keep cca job 20261210-1-ab12'))).toBe(true)
  })

  test('a shell that wrote within ten minutes holds it', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await startServer($, w)
    w.mtimes.set(SERVER_OUT, w.clock.now())
    await w.clock.advance(QUIET_MS - 1)
    w.cpu.tables.push(table('0:01.00'))
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    await w.clock.advance(IDLE_SAMPLE_MS)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: a background shell is working.')
  })

  test('a quiet shell whose processes use CPU, as a render that prints nothing, holds it', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await startServer($, w)
    w.mtimes.set(SERVER_OUT, w.clock.now())
    await w.clock.advance(QUIET_MS)
    w.cpu.tables.push(table('0:01.00'), table('0:09.00'))
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    await w.clock.advance(IDLE_SAMPLE_MS)
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: a background shell is working.')
  })

  test('a turn that starts while a shell is judged holds it, and its end judges again', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await startServer($, w)
    w.mtimes.set(SERVER_OUT, w.clock.now())
    await w.clock.advance(QUIET_MS)
    w.cpu.tables.push(table('0:01.00'))
    await $.session.compact({ trigger: 'manual', messages })
    await w.clock.advance(0)
    const turnId = await startTurn($)
    await w.clock.advance(IDLE_SAMPLE_MS)
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    // The server answered in that turn.
    w.mtimes.set(SERVER_OUT, w.clock.now())
    await endTurn($, w, turnId, [{ id: 'b7', type: 'shell', description: 'dev server' }])
    await w.clock.advance(0)
    await w.clock.advance(IDLE_SAMPLE_MS)
    await w.clock.advance(0)
    expect(w.ran).toEqual([])
    expect(w.debug).toContain('restart after compaction waits: a background shell is working.')
  })

  test('a compaction an organization plugin hid is found by the prune, and restarts the session at the turn end', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await w.prunes.started(1)
    await Promise.all(w.prunes.ended)
    w.prunes.chunks.push({ stream: 'stdout', text: 'compacted: /Users/me/.claude-shared/projects/p/x.jsonl\n' })
    await turn($, w, [])
    await Promise.all(w.prunes.ended)
    await w.clock.advance(0)
    expect(w.ran).toEqual(['exit'])
    expect(w.logs.some(line => line.startsWith('pruned'))).toBe(false)
  })

  const quiet = [
    ['CCA_COMPACT_RESTART=off', { ...TERMINAL, CCA_COMPACT_RESTART: 'off' }, { trigger: 'manual' as const, messages }],
    ['CCA_REFRESH=off, a setting of 0.14.0, now nothing', { ...TERMINAL, CCA_REFRESH: 'off' }, { trigger: 'manual' as const, messages }],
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
      const restarts = name.startsWith('CCA_REFRESH') ? ['exit'] : []
      expect(w.ran).toEqual(restarts)
      expect(w.files.has(SWITCH)).toBe(restarts.length > 0)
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

test('only shells, sleep, tail, grep, cat and a job follower count as waiting, by the first word of the command line', () => {
  const procs = (program: string) => tree(`${SELF} 1 0:50.00 claude\n7 ${SELF} 0:00.10 ${TOOL_BASH}\n8 7 0:00.10 ${program}\n`, SELF)
  expect(['/bin/sleep 15', 'tail -f x', 'grep -q done f', '/usr/bin/perl /Users/me/.local/share/cc-accounts/libexec/cca-job attach 1-a'].map(p => onlyWaiting(procs(p)))).toEqual([true, true, true, true])
  expect(['/usr/bin/perl /tmp/build.pl', 'python3 -m http.server', '/usr/bin/ssh box', 'make ci', 'node server.js', 'python3 run.py', ''].map(p => onlyWaiting(procs(p)))).toEqual([false, false, false, false, false, false, false])
})

test("only the Bash tool's shells are judged: Claude Code's own processes are left out, and finding no shell is not waiting", () => {
  const procs = tree(`${SELF} 1 0:50.00 claude\n5 ${SELF} 0:01.00 /bin/sh -c exec 3<&0\n6 5 0:02.00 /usr/bin/git cat-file\n7 ${SELF} 0:00.10 ${TOOL_BASH}\n8 7 0:00.10 sleep 60\n`, SELF)
  expect([...procs.keys()]).toEqual(['7', '8'])
  expect(onlyWaiting(procs)).toBe(true)
  expect(onlyWaiting(tree(`${SELF} 1 0:50.00 claude\n5 ${SELF} 0:01.00 /usr/bin/git cat-file\n`, SELF))).toBe(false)
})

test("ps's CPU times read in seconds, and a tree's use between two samples", () => {
  expect(['0:01.50', '12:03.25', '2:01:00', '1-00:00:01', 'x'].map(cpuSeconds)).toEqual([1.5, 723.25, 7260, 86401, Number.NaN])
  const before = treeCpu(`1 0 9:00.00\n${SELF} 1 0:50.00\n7 ${SELF} 0:01.00 ${TOOL_BASH}\n8 7 0:02.00 x\n9 1 5:00.00\n`, SELF)
  expect([...before]).toEqual([['7', 1], ['8', 2]])
  // 7 used 0.5 s more, 8 ended, 10 started and used 0.25 s.
  const after = treeCpu(`${SELF} 1 0:51.00\n7 ${SELF} 0:01.50 ${TOOL_BASH}\n10 7 0:00.25 x\n`, SELF)
  expect(cpuUsed(before, after)).toBe(0.75)
})

test("a job's header names its id and folder; any other first line is no job", () => {
  expect(parseHeader('cca job 20261210-195811-c9b6 /Users/me/jobs/20261210-195811-c9b6\n')).toEqual({ id: '20261210-195811-c9b6', dir: '/Users/me/jobs/20261210-195811-c9b6' })
  expect(['ready on :3000', 'cca job x relative/dir', 'cca job  /a', ''].map(parseHeader)).toEqual([undefined, undefined, undefined, undefined])
})

test('megabytes round to whole ones', () => {
  expect([0, 1.4 * 2 ** 20, 670.6 * 2 ** 20].map(megabytes)).toEqual(['0 MB', '1 MB', '671 MB'])
})

