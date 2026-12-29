// The world beneath the plugin in its tests: an in-memory disk, the session's
// id, the processes it signals, its agents, the tools the engine answers
// (CronList, CronCreate and CronDelete keep the session's scheduled
// prompts, which a move carries over), and the turns of the main loop with what their Stop hook
// (record-tasks.py) leaves.
import { mock, type Engine } from 'claude-code/testing'
import type { AgentInfo, On, TurnUsage } from 'claude-code'
import type { Task } from '../hooks/background'
import { followUpText, formatReading, readingOf, type Move } from '../hooks/usage'

// A scheduled wakeup as CronList lists it.
export type Cron = { schedule: string; recurring: boolean; prompt: string; nextFireAt?: number }

export const HOME = '/Users/me'
export const ROOT = `${HOME}/.claude-shared/accounts`
export const SESSION = '0f4a6c1e-1111-4222-8333-944455556666'
export const SWITCH = `${ROOT}/switch/123`
export const RECORD = `${ROOT}/background/${SESSION}`
export const BY_SESSION = `${ROOT}/by-session/${SESSION}`
// This process is 500; cca (terminal) is its parent, 400.
export const SELF = '500'
// Where Claude Code writes a background shell's output for this session.
export const TASKS = '/tmp/claude/project/session/tasks'
export const PARENT = '400'
export const STARTED = { tty: 'ttys003', started: 'Wed Dec 23 18:51:36 2026' }
export const TERMINAL = { CLAUDE_ACCOUNT: '1', CCA_MODE: 'terminal', CCA_PID: PARENT, CLAUDE_ACCOUNT_SWITCH_FILE: SWITCH }
export const STREAM = { CLAUDE_ACCOUNT: '1', CCA_MODE: 'stream', CCA_PID: SELF }
// VS Code under cca-stream (pid 123), which reopens the conversation from the switch file.
export const SUPERVISOR = '123'
export const SUPERVISED = { ...STREAM, CLAUDE_ACCOUNT_SWITCH_FILE: SWITCH, CCA_STREAM_PID: SUPERVISOR }
export const START = { cwd: '/work', surface: 'terminal', isInteractive: true } as const
// The Claude desktop app starts Claude Code itself, not through cca, and signs
// the session in with its own login, here account 2's, leaving the config dir
// unset (~/.claude, account 1's).
export const DESKTOP = { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_ACCOUNT_UUID: 'uuid-two' }

export const run = (args: string) => ({
  command: 'account',
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 100 },
}) as const

export const SHELL: Task = { id: 'b1', type: 'shell', description: 'npm test' }
export const SCOUT: Task = { id: 'a1', type: 'subagent', description: 'scout' }

// `signalsToDie`: how many signals the process takes before it exits; a
// session in the middle of a turn survives its first SIGINT.
export function world(on: On, env: Record<string, string>, signalsToDie = 1) {
  const files = new Map<string, string>([
    [`${ROOT}/accounts.tsv`, `1\t${HOME}/.claude\n2\t${HOME}/.claude-two\n3\t${HOME}/.claude-three\n`],
    [`${HOME}/.claude.json`, '{"oauthAccount":{"emailAddress":"one@example.com","accountUuid":"uuid-one"}}'],
    [`${HOME}/.claude-two/.claude.json`, '{"oauthAccount":{"emailAddress":"two@example.com","accountUuid":"uuid-two"}}'],
  ])
  const ran: string[] = []
  const statuses: (string | undefined)[] = []
  const logs: string[] = []
  const killed: string[][] = []
  const agents: AgentInfo[] = []
  // What each tool answers, by tool name, and the tools that refuse.
  const results = new Map<string, unknown>()
  // The text a tool answers with, where a test reads it: none otherwise.
  const texts = new Map<string, string>()
  // The session's scheduled prompts as the cron tools keep them; `made`
  // numbers the ids CronCreate gives.
  const crons = { jobs: [] as { id: string; cron: string; humanSchedule: string; prompt: string; recurring?: boolean; nextFireAt?: number }[], made: 0 }
  const denied = new Map<string, string>()
  // The tools that answer with an error and no text.
  const errors = new Set<string>()
  // Every path written with fs.write, and the cca-stream pids told a switch was withdrawn.
  const writes: string[] = []
  const released: string[] = []
  // Pids of other sessions' processes that still run.
  const running = new Set<string>()
  // Every process on the machine, as `ps -axo pid=,ppid=,rss=` lists them.
  const processes = { table: '' }
  // Other sessions' processes a test lets be signalled: how many signals each
  // still takes before it exits, when it leaves `running`. And the helper
  // processes still running, each with its parent, as `ps -o pid=,ppid=` lists them.
  const others = new Map<string, number>()
  const helpers = new Map<string, string>()
  // Probes of accounts: the ones asked, in order, what each answers (the
  // reading its run saves; none: it is refused and saves nothing new), and
  // the ones whose run hangs.
  const probes = { asked: [] as string[], answers: new Map<string, string>(), fails: new Set<string>() }
  // The rate-limit windows the session's last response reported.
  const limits: { kind: string; percentUsed: number; resetsAt?: string }[] = []
  // The folder the session's shell is in was deleted (a removed worktree):
  // a command started there cannot start.
  const folder = { gone: false }
  // Files that cannot be saved, by path prefix: renaming into place fails.
  const failWrites = new Set<string>()
  mock.env(on, { HOME, ...env })
  const clock = mock.clock(on)
  // A directory exists while it holds a file.
  on('fs.exists', async (_$, e) => ({ value: files.has(e.path) || [...files.keys()].some(path => path.startsWith(`${e.path}/`)) }))
  // When each file last changed, in clock milliseconds; absent, at its write.
  const mtimes = new Map<string, number>()
  on('fs.stat', async (_$, e) => {
    if (!files.has(e.path)) throw new Error(`stat ${e.path} failed: ENOENT`)
    return { value: { kind: 'file', size: (files.get(e.path) ?? '').length, mtimeMs: mtimes.get(e.path) ?? clock.now(), isLink: false } as never }
  })
  on('fs.read', async (_$, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)
    return { value: text }
  })
  on('fs.list', async (_$, e) => {
    const dir = `${e.path ?? ''}/`
    const names = [...files.keys()].filter(path => path.startsWith(dir) && !path.slice(dir.length).includes('/'))
    return { value: names.map(path => ({ name: path.slice(dir.length), kind: 'file', size: 0, mtimeMs: 0, isLink: false })) as never }
  })
  on('fs.write', async (_$, e) => {
    writes.push(e.path)
    files.set(e.path, e.text)
    return { value: undefined }
  })
  // The session's $.state, as the host holds it across reloads of the
  // plugin: a test seeds it to stand as what an earlier load saved.
  const state = new Map<string, unknown>()
  on('state.get', async (_$, e) => {
    const key = `${e.plugin}.${e.key}`
    return { value: { value: state.get(key) as never, version: state.has(key) ? 1 : 0 } }
  })
  // Run once at the next save of $.state: what happens while it is awaited.
  const during = { save: undefined as (() => void) | undefined }
  on('state.set', async (_$, e) => {
    state.set(`${e.plugin}.${e.key}`, JSON.parse(JSON.stringify(e.value)))
    const now = during.save
    during.save = undefined
    now?.()
    return { value: { isSet: true, version: 1 } }
  })
  // The conversation on screen, until a test puts another there.
  const screen = { session: SESSION }
  on('session.id', async () => ({ value: screen.session }))
  // The model the session runs on, as $.session.model() answers; a thrown
  // error when `model.fails`.
  const model: { value: unknown; fails: boolean } = { value: 'claude-opus-5-5', fails: false }
  on('session.model', async () => {
    if (model.fails) throw new Error('no session bound')
    return { value: model.value as never }
  })
  // The live context window, as $.session.usage() answers: no `percent`
  // until a test sets one, as before a window's first response.
  const window: { window: number; percent?: number } = { window: 200000 }
  on('session.usage', async () => ({ value: { startedAt: 0, context: { ...window }, rateLimits: [...limits] } as never }))
  // The session's folder: where it started, until a test moves it, as the
  // desktop app moves a session it started in a standby folder.
  const where = { root: '/' }
  on('session.root', async () => ({ value: where.root }))
  on('session.start', async (_$, e) => {
    where.root = e.cwd
    return { cwd: e.cwd }
  })
  on('session.measure', async (_$, e) => ({ changed: e.changed }))
  // A transcript prune: every child's argv, what it prints, how it ends, a
  // promise per child that settles once it has, `started(n)`, which settles
  // once n children have started, and `hold`, which a child waits for before
  // it prints and ends.
  const starts: { count: number; found: () => void }[] = []
  const prunes = {
    argv: [] as string[][],
    chunks: [] as { stream: 'stdout' | 'stderr'; text: string }[],
    code: 0 as number | null,
    signal: null as string | null,
    ended: [] as Promise<void>[],
    hold: undefined as Promise<void> | undefined,
    started: (count: number) =>
      prunes.argv.length >= count ? Promise.resolve() : new Promise<void>(found => { starts.push({ count, found }) }),
  }
  on('process.spawn', async function* (_$, e) {
    prunes.argv.push([...e.argv])
    for (const start of starts.filter(start => prunes.argv.length >= start.count)) {
      starts.splice(starts.indexOf(start), 1)
      start.found()
    }
    let end = () => {}
    prunes.ended.push(new Promise<void>(resolve => { end = resolve }))
    try {
      await prunes.hold
      for (const chunk of prunes.chunks) yield chunk
      return { value: { code: prunes.code, signal: prunes.signal } }
    } finally {
      end()
    }
  })
  on('command.register', async (_$, e) => ({ value: { command: e.name } }))
  // Prompts the plugin submitted to this session, and messages it sent to
  // others; `undeliverable`: a send reaches nobody.
  const submitted: string[] = []
  const sent: { to: string; text: string }[] = []
  const delivery = { undeliverable: false }
  on('prompt.submit', async (_$, e) => {
    submitted.push(e.text)
    return { text: e.text }
  })
  // The engine's side of a delivery and of the end. A stored row needs none.
  on('session.receive', async (_$, e) => ({ text: e.text }))
  on('session.end', async () => ({ sessionId: SESSION }))
  on('session.send', async (_$, e) => {
    if (delivery.undeliverable) return { isDelivered: false, reason: 'no session by that id is running' }
    sent.push({ to: e.to, text: e.text })
    return { isDelivered: true }
  })
  // `fails`: /exit throws, and the process runs on.
  const exit = { fails: false }
  on('command.run', { command: 'exit' }, async (_$, e) => {
    ran.push(e.command)
    if (exit.fails) throw new Error('the exit was cancelled')
    return {}
  })
  // The conversation's transcript, which the plugin reads the end of; null: unreadable.
  const transcript: { tail: string | null } = { tail: '' }
  // The session's model setting, as the /config menu shows it.
  const settings = { model: 'claude-fable-5-1' }
  on('config.list', async () => ({
    value: [{ key: 'model', label: 'Model', kind: 'select', value: settings.model, provider: { kind: 'core' } }] as never,
  }))
  // How long the agent list takes to answer, in clock milliseconds: a wait
  // that lets another timer run meanwhile.
  // `agentsFailAfter`: the agent list answers that many times, then fails.
  const slow = { agentsMs: 0, agentsFailAfter: Infinity }
  on('agent.list', async () => {
    if (slow.agentsMs > 0) await clock.sleep(slow.agentsMs)
    if (slow.agentsFailAfter <= 0) throw new Error('agent list unavailable')
    slow.agentsFailAfter -= 1
    return { value: agents }
  })
  // The plugin's store across sessions, and the prompt box's draft.
  const store = new Map<string, unknown>()
  on('store.get', async (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', async (_$, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', async (_$, e) => {
    store.delete(e.key)
    return { value: undefined }
  })
  const draft = { text: '' }
  on('prompt.read', async () => ({ value: { text: draft.text, cursor: draft.text.length } as never }))
  on('prompt.fill', async (_$, e) => {
    draft.text = e.mode === 'replace' ? e.text : draft.text + e.text
    return { isFilled: true } as never
  })
  // The engine's compaction: the conversation as it ran over it.
  on('session.compact', async (_$, e) => ({ messages: e.messages }))
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  // Whether the plugin's saved state still held a turn as each one was settled.
  const atTurnEnd: unknown[] = []
  on('turn.complete', async (_$, e) => {
    atTurnEnd.push((state.get('cc-accounts.switching') as { turn?: unknown } | undefined)?.turn)
    return { text: e.answer }
  })
  // The tools the plugin registered, by name.
  const tools = new Map<string, unknown>()
  // The tools the model can call. A session started with `--tools ""` has no
  // built-in one: it takes none from plugins, and a call of one rejects.
  // `refuses`: a tool of the plugin's is refused for another reason.
  const builtIn = { refuses: false, names: ['Bash', 'CronCreate', 'CronDelete', 'CronList', 'TaskStop'] }
  on('tool.list', async () => ({ value: [...builtIn.names, 'mcp__docs__read'].map(name => ({ name, description: '', mcp: name.startsWith('mcp__') })) }))
  on('tool.register', async (_$, e) => {
    if (builtIn.refuses) throw new Error('registry full')
    if (builtIn.names.length === 0) throw new Error(`"${e.name}" refused: this session has no built-in tools (--tools "")`)
    tools.set(e.name, e)
    // Plain data only crosses the engine: the engine itself adds `dispose`.
    return { value: { tool: `mcp__cc-accounts__${e.name}` } as never }
  })
  on('tool.call', async (_$, e) => {
    if (e.tool.startsWith('Cron') && !builtIn.names.includes(e.tool)) throw new Error(`no tool named "${e.tool}" in this session`)
    // A stop is a step of the switch: `ran` keeps it in order with the exit.
    if (e.tool === 'TaskStop') ran.push(`TaskStop ${(e as { task_id?: string }).task_id}`)
    const deny = denied.get(e.tool)
    if (deny !== undefined) return { deny }
    if (errors.has(e.tool)) return { result: undefined as never, text: '', isError: true }
    const call = e as unknown as { id?: string; cron?: string; prompt?: string; recurring?: boolean }
    if (e.tool === 'CronList' && !results.has('CronList')) return { result: { jobs: crons.jobs.map(job => ({ ...job })) } as never, text: '' }
    if (e.tool === 'CronDelete') {
      ran.push(`CronDelete ${call.id}`)
      crons.jobs = crons.jobs.filter(job => job.id !== call.id)
      return { result: { id: call.id } as never, text: '' }
    }
    if (e.tool === 'CronCreate') {
      crons.made += 1
      // As CronList lists it: the flag for a recurring job alone.
      const job = { id: `n${crons.made}`, cron: call.cron ?? '', humanSchedule: call.cron ?? '', prompt: call.prompt ?? '', ...(call.recurring !== false && { recurring: true }) }
      ran.push(`CronCreate ${job.cron}`)
      crons.jobs.push(job)
      return { result: { id: job.id, humanSchedule: job.humanSchedule, recurring: job.recurring } as never, text: '' }
    }
    return { result: results.get(e.tool) as never, text: texts.get(e.tool) ?? '' }
  })
  let signals = 0
  // The Claude Code process's physical footprint in bytes (refresh.ts), and
  // the CPU its children used as `ps -axo pid=,ppid=,time=` lists them.
  const memory = { bytes: 0 }
  const cpu = { tables: [] as string[] }
  // Folders made and modes set, as their commands ran (inbox.ts).
  const modes: string[] = []
  // own.py's runs, and how many had run when each load reached the engine;
  // `fail`: what a failing run prints; `foreign`: the conversations another
  // account owns, each given away (a line printed) at its first run; `loaded`:
  // the ids that reached the engine; `refuse`: what the engine's load throws,
  // as it does under a turn or a dialog. The engine's side of a load answers
  // { skip }: { id } is core's alone, and a test's hook may not give one.
  const owns = {
    argv: [] as string[][],
    atLoad: [] as number[],
    loaded: [] as (string | undefined)[],
    fail: undefined as string | undefined,
    foreign: new Set<string>(),
    refuse: undefined as string | undefined,
  }
  on('session.load', async (_$, e) => {
    if (owns.refuse !== undefined) throw new Error(owns.refuse)
    owns.atLoad.push(owns.argv.length)
    owns.loaded.push(e.id)
    return { skip: 'loaded by the test engine' }
  })
  // What the session is doing, as `$.session.info()` reads it (own.ts).
  const activity = { status: 'idle' as 'busy' | 'waiting' | 'idle' }
  on('session.state', async (_$, e) => ({ status: e.status }))
  on('session.info', async () => ({ value: { transcriptPath: '', state: { status: activity.status } } as never }))
  const done = (exitCode: number, stderr = '') =>
    ({ value: { exitCode, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false } })
  on('process.run', async (_$, e) => {
    if (folder.gone && e.init?.cwd === undefined) throw new Error(`$.process.run(${e.argv[0]}) failed to start: ENOENT`)
    // own.py: a conversation given to this session's account (own.ts).
    if (e.argv[0] === 'python3' && (e.argv[1] ?? '').endsWith('/own.py')) {
      owns.argv.push([...e.argv])
      if (owns.fail !== undefined) return done(1, owns.fail)
      const session = e.argv[e.argv.indexOf('--session') + 1] ?? ''
      if (!owns.foreign.delete(session)) return done(0, '')
      return { value: { exitCode: 0, stdout: `${session}.jsonl: now owned by account x\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    // When this process started and its terminal, and Ghostty asked for its tabs (open.ts).
    if (e.argv[0] === 'env' && e.argv[3] === 'ps') {
      return { value: { exitCode: 0, stdout: `${STARTED.tty}  ${STARTED.started}    \n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === 'python3' && (e.argv[2] ?? '').endsWith('/open_sessions.py')) {
      ran.push('open_sessions.py')
      return done(0)
    }
    if (e.argv[0] === 'python3' && (e.argv[2] ?? '').endsWith('/end_guard.py')) {
      ran.push(`end_guard.py ${e.argv[3]}`)
      return done(0)
    }
    if (e.argv[0] === 'env' && e.argv[1] === 'CCA_PROBE=1' && (e.argv[2] ?? '').endsWith('/bin/cca')) {
      // A probe of an account (probe.ts): the run saves the reading its
      // reply carried, here what a test said the account answers.
      const account = e.argv[3] ?? ''
      probes.asked.push(account)
      if (probes.fails.has(account)) throw new Error('timed out')
      const answer = probes.answers.get(account)
      if (answer !== undefined) files.set(`${ROOT}/usage/${account}.json`, answer)
      return done(answer === undefined ? 1 : 0)
    }
    if (e.argv[0] === 'mv') {
      // mv -f <from> <to>
      const to = e.argv[3] ?? ''
      if ([...failWrites].some(prefix => to.startsWith(prefix))) return done(1, `mv: rename to ${to}: Permission denied`)
      const text = files.get(e.argv[2] ?? '')
      if (text === undefined) return done(1, 'No such file or directory')
      files.set(e.argv[3] ?? '', text)
      files.delete(e.argv[2] ?? '')
      return done(0)
    }
    // footprint.py: the session's memory, as a test set it; 0 reads as unreadable.
    if (e.argv[0] === 'python3' && (e.argv[1] ?? '').endsWith('/footprint.py')) {
      return memory.bytes > 0 ? { value: { exitCode: 0, stdout: `${memory.bytes}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } : done(1, 'proc_pid_rusage failed')
    }
    // head -n 1 <file>: its first line.
    if (e.argv[0] === 'head') {
      const text = files.get(e.argv[3] ?? '')
      return text === undefined ? done(1, 'No such file or directory') : { value: { exitCode: 0, stdout: `${text.split('\n')[0]}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === 'touch') {
      const file = e.argv[1] ?? ''
      if ([...failWrites].some(prefix => file.startsWith(prefix))) return done(1, `touch: ${file}: Permission denied`)
      const folderOf = file.slice(0, file.lastIndexOf('/') + 1)
      if (![...files.keys()].some(path => path.startsWith(folderOf))) return done(1, `touch: ${file}: No such file or directory`)
      files.set(file, files.get(file) ?? '')
      return done(0)
    }
    // mkdir -p <folder>: the files map has no folders to make.
    if (e.argv[0] === 'mkdir') {
      modes.push(e.argv.join(' '))
      return done(0)
    }
    if (e.argv[0] === 'chmod') {
      modes.push(e.argv.join(' '))
      return done(0)
    }
    if (e.argv[0] === 'rm') {
      // rm -f <path> always succeeds; rm <path> fails when it is gone, as for a second remover.
      if (e.argv[1] === '-f') {
        files.delete(e.argv[2] ?? '')
        return done(0)
      }
      return files.delete(e.argv[1] ?? '') ? done(0) : done(1, 'No such file or directory')
    }
    if (e.argv[0] === 'kill' && e.argv[1] === '-USR1') {
      released.push(e.argv[2] ?? '')
      return done(0)
    }
    if (e.argv[0] === 'ps' && e.argv[3] === 'pid=,ppid=,time=,args=') {
      // Each call reads the next table a test set, then the last again.
      const stdout = (cpu.tables.length > 1 ? cpu.tables.shift() : cpu.tables[0]) ?? ''
      return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === 'ps' && e.argv[1] === '-axo') {
      // ps -axo pid=,ppid=,rss=: every process, as a test listed them.
      return { value: { exitCode: 0, stdout: processes.table, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === 'ps' && e.argv[2] === 'pid=,ppid=') {
      const stdout = (e.argv[4] ?? '').split(',').filter(pid => helpers.has(pid)).map(pid => `${pid} ${helpers.get(pid)}\n`).join('')
      return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === 'ps') {
      // ps -o pid= -p a,b,c: the ones in `running`.
      const asked = (e.argv[4] ?? '').split(',')
      const stdout = asked.filter(pid => running.has(pid)).map(pid => `${pid}\n`).join('')
      return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const tailCommand = /tail (?:-q )?-(n|c) ([0-9]+)/.exec(e.argv[2] ?? '')
    if (e.argv[0] === '/bin/sh' && tailCommand !== null) {
      // The end of the transcript as tail cuts it (-n lines, -c bytes), for
      // why a turn failed, and cut at 4 MiB as $.process.run does.
      if (transcript.tail === null) return done(1, 'tail: No such file or directory')
      // Where the command first keeps the rows a message's delivery leaves
      // (inbox.ts), so does this.
      const text = (e.argv[2] ?? '').includes('(user|attachment|queue-operation)')
        ? transcript.tail.split(/(?<=\n)/).filter(row => /"type":"(user|attachment|queue-operation)"/.test(row) && !row.includes('"type":"tool_result"')).join('')
        : transcript.tail
      const count = Number(tailCommand[2])
      const end = tailCommand[1] === 'c'
        ? text.slice(Math.max(0, text.length - count))
        : text.split(/(?<=\n)/).slice(-count).join('')
      const limit = 4 * 1024 * 1024
      return {
        value: { exitCode: 0, stdout: end.slice(0, limit), stderr: '', isStdoutTruncated: end.length > limit, isStderrTruncated: false },
      }
    }
    if (e.argv[0] === '/bin/sh' && (e.argv[2] ?? '').includes('queue-operation')) {
      // The transcript's rows on the ends of the tasks asked for (background.ts).
      if (transcript.tail === null) return done(1, `no transcript of ${SESSION}`)
      const asked = [...(e.argv[2] ?? '').matchAll(/<task-id>[^<]+<\/task-id>/g)].map(match => match[0])
      const rows = transcript.tail.split('\n').filter(row => row.includes('"type":"queue-operation"') && asked.some(tag => row.includes(tag)))
      return { value: { exitCode: 0, stdout: rows.map(row => `${row}\n`).join(''), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === '/bin/sh') {
      return { value: { exitCode: 0, stdout: `${SELF}\n ${PARENT}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    const other = e.argv[0] === 'kill' ? e.argv[2] ?? '' : ''
    if (others.has(other) || helpers.has(other)) {
      const left = others.get(other) ?? 0
      if (e.argv[1] === '-0') return done(left > 0 ? 0 : 1, left > 0 ? '' : 'No such process')
      killed.push([...e.argv])
      helpers.delete(other)
      if (left > 0) others.set(other, left - 1)
      if (left === 1) running.delete(other)
      return done(0)
    }
    const exited = signals >= signalsToDie
    if (e.argv[1] === '-0') {
      // kill -0: whether the process still runs.
      return { value: { exitCode: exited ? 1 : 0, stdout: '', stderr: exited ? 'No such process' : '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    killed.push([...e.argv])
    signals += 1
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // Lines for the debug log alone are kept apart from the transcript's, and
  // a test can wait for `count` lines, in either, that work it did not await
  // will log.
  const debug: string[] = []
  const waiting: { wanted: (line: string) => boolean; count: number; found: () => void }[] = []
  const seen = (wanted: (line: string) => boolean) => [...logs, ...debug].filter(wanted).length
  const logged = (wanted: (line: string) => boolean, count = 1) =>
    seen(wanted) >= count ? Promise.resolve() : new Promise<void>(found => { waiting.push({ wanted, count, found }) })
  on('ui.log', async (_$, e) => {
    ;(e.to === 'debug' ? debug : logs).push(e.text)
    for (const waiter of waiting.filter(waiter => seen(waiter.wanted) >= waiter.count)) {
      waiting.splice(waiting.indexOf(waiter), 1)
      waiter.found()
    }
    return { value: undefined }
  })
  on('ui.status', async (_$, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  return {
    modes,
    files, ran, statuses, logs, clock, killed, agents, state, results, texts, crons, exit, denied, errors, during, limits, running, writes, released, slow, transcript, settings, model,
    folder, failWrites, where, prunes, debug, logged, submitted, sent, delivery, window, processes, others, helpers, probes, memory,
    store, draft, mtimes, cpu, tools, builtIn, owns, activity, atTurnEnd, screen,
  }
}

// The API-error row Claude Code appends to the transcript when `error` ends a turn.
export function apiError(error: string): string {
  return `${JSON.stringify({ type: 'assistant', isApiErrorMessage: true, error, message: { role: 'assistant', content: [] } })}\n`
}

// The row Claude Code appends to the transcript the moment a background task
// ends, whether or not a turn runs; without `status`, a monitor's event.
export function taskNote(id: string, status: string | undefined, operation = 'enqueue'): string {
  const said = status === undefined ? '<summary>Monitor event</summary>' : `<status>${status}</status>\n<summary>Background command "x" ${status}</summary>`
  const content = `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>${TASKS}/${id}.output</output-file>\n${said}\n</task-notification>`
  return `${JSON.stringify({ type: 'queue-operation', operation, timestamp: '2026-12-26T19:00:40.209Z', sessionId: SESSION, content })}\n`
}

// The session holds these wakeups, as CronList lists them.
export function schedule(w: ReturnType<typeof world>, crons: readonly Cron[]): void {
  w.crons.jobs = crons.map((cron, index) => ({
    id: `c${index}`,
    cron: cron.schedule,
    humanSchedule: cron.schedule,
    prompt: cron.prompt,
    ...(cron.recurring && { recurring: true }),
    ...(cron.nextFireAt !== undefined && { nextFireAt: cron.nextFireAt }),
  }))
}

let turns = 0

// A main-loop turn starts; its id.
export async function startTurn($: Engine): Promise<string> {
  turns += 1
  const turnId = `turn-${turns}`
  await $.turn.start({ text: 'go', turnId })
  return turnId
}

// The turn ends. With `stop`, its Stop hook ran and listed that work; without
// (an interrupt, an API error), it did not.
export async function endTurn(
  $: Engine,
  w: ReturnType<typeof world>,
  turnId: string,
  stop?: readonly Task[],
  usage?: TurnUsage,
): Promise<void> {
  if (stop !== undefined) w.files.set(RECORD, `${JSON.stringify({ tasks: stop })}\n`)
  const reason = stop === undefined ? 'error' : 'answer'
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId, reason, ...(usage && { usage }) })
}

// What a turn on `model` cost: `output` output tokens and nothing else.
export function cost(model: string, output: number): TurnUsage {
  return { model, input_tokens: 0, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
}

// A whole turn whose Stop hook listed `stop`, after which the session holds
// the wakeups `crons`.
export async function turn(
  $: Engine,
  w: ReturnType<typeof world>,
  stop: readonly Task[],
  crons: readonly Cron[] = [],
  usage?: TurnUsage,
): Promise<void> {
  schedule(w, crons)
  await endTurn($, w, await startTurn($), stop, usage)
}

type World = ReturnType<typeof world>

// A reset time no test reaches.
export const LATER = '2100-01-01T00:00:00Z'

// The switch request for a move from 1 to 2.
export function request(move: Partial<Move> = {}): string {
  const text = followUpText({ from: '1', to: '2', stop: undefined, interrupted: false, stopped: [], ...move })
  return `2 ${SESSION}\n${text === undefined ? '' : `${text}\n`}`
}

// The session's own account (1) reports these windows.
export function limits(w: World, fiveHour: number, weekly = 0, resetsAt = LATER): void {
  w.limits.splice(0, w.limits.length,
    { kind: 'five_hour', percentUsed: fiveHour, resetsAt },
    { kind: 'seven_day', percentUsed: weekly, resetsAt: LATER })
}

// Another account's reading, as one of its sessions saved it.
export function saved(w: World, account: string, fiveHour: number, weekly?: number, resetsAt = LATER): void {
  const reading = readingOf(account, 0, [
    { kind: 'five_hour', percentUsed: fiveHour, resetsAt: LATER },
    ...(weekly === undefined ? [] : [{ kind: 'seven_day', percentUsed: weekly, resetsAt }]),
  ])
  w.files.set(`${ROOT}/usage/${account}.json`, formatReading(reading))
}

export function signInThree(w: World): void {
  w.files.set(`${HOME}/.claude-three/.claude.json`, '{"oauthAccount":{"emailAddress":"three@example.com"}}')
}

// Another live (or ended) session on `account`, started in `cwd`.
export function session(w: World, pid: number, account: string, live = true, cwd = '/x', name = ''): void {
  w.files.set(`${HOME}/.claude-shared/sessions/${pid}.json`, JSON.stringify({ pid, sessionId: `s-${pid}`, cwd, name }))
  w.files.set(`${ROOT}/by-session/s-${pid}`, `${account}\n`)
  if (live) w.running.add(String(pid))
}

// A subagent as the agent list answers it: what a test states, and the rest
// of AgentInfo at neutral values. A status the task list has no word for
// (waiting, idle) reads as running there.
export function agent(fields: Pick<AgentInfo, 'id' | 'description' | 'type' | 'status'>): AgentInfo {
  const { status } = fields
  const taskStatus: AgentInfo['taskStatus'] = status === 'waiting' || status === 'idle' ? 'running' : status
  return {
    kind: 'local_agent', taskStatus, label: fields.description, startTime: 0, cwd: '/',
    tokenCount: 0, tokenSamples: [], hasRow: true, ...fields,
  }
}
