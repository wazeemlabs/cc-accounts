// The work a session runs in the background (subagents, shells, monitors,
// workflows), which ending its process would stop. Pure: register.ts does
// the reading and writing.
//
// Claude Code lists that work in its Stop hook's input (`background_tasks`)
// at the end of every main-loop turn. A hooks module's own classic.Stop hook
// is not reliable for it: where the built-in cc-plugin-sec-default plugin is
// seated (Team and Enterprise organizations, managed settings) it sends the
// event on past every installed plugin. So the plugin's command hook,
// record-tasks.py, saves the list to a file, and the module reads it when the
// turn completes. A turn that ends without Stop (interrupted, or an API error
// such as a usage limit) leaves the file as the module marked it at the
// turn's start, and the work started meanwhile is known from the tool calls
// that started it. Which of it has ended since is known from two places: the
// transcript, where Claude Code writes a task's notification the moment the
// task ends (endedIn), and the TaskStop calls, which send none (taskStopped).
// Without them a long turn cut by a usage limit left every shell it had
// started listed as running (2026-12-27: 55 of them, nearly all finished),
// and the session could not leave the account that had run out.

// `output`: where a background shell writes, from the tool call that started
// it (the Stop hook's list has none), which tells whether it only waits
// (passive.ts).
export type Task = { id: string; type: string; description: string; output?: string }

// The record file: the work in flight when the last turn ended, or the mark
// that a turn started and no Stop has run since.
export type TaskRecord = { kind: 'tasks'; tasks: Task[] } | { kind: 'turn'; turnId: string }

// Agent states after which an agent no longer runs (AgentStatus).
export const ENDED_AGENT = new Set(['completed', 'failed', 'killed'])

export function turnMark(turnId: string): string {
  return `${JSON.stringify({ turn: turnId })}\n`
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function taskOf(value: unknown): Task | undefined {
  if (!isObject(value) || typeof value.id !== 'string' || value.id === '' || typeof value.type !== 'string') {
    return undefined
  }
  const description = typeof value.description === 'string' ? value.description : ''
  return { id: value.id, type: value.type, description }
}

// undefined: the file is not a record (a partial write, another version's).
// The wakeups a record from 0.4.1 lists under `crons`, and the count 0.14.0
// keeps under `wakeups`, are ignored.
export function parseRecord(text: string): TaskRecord | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // Not JSON: the caller reports it and keeps what it knew.
    return undefined
  }
  if (!isObject(value)) return undefined
  if (typeof value.turn === 'string') return { kind: 'turn', turnId: value.turn }
  if (!Array.isArray(value.tasks)) return undefined
  const tasks = value.tasks.map(taskOf)
  if (!tasks.every(task => task !== undefined)) return undefined
  return { kind: 'tasks', tasks: tasks as Task[] }
}

// The background task a tool call started, read from its input and result.
export function taskStarted(tool: string, input: Record<string, unknown>, result: unknown): Task | undefined {
  if (!isObject(result)) return undefined
  const said = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '')
  const id = (key: string) => (typeof result[key] === 'string' && result[key] !== '' ? (result[key] as string) : undefined)
  let task: Task | undefined
  if (tool === 'Bash') {
    const taskId = id('backgroundTaskId')
    const output = id('backgroundOutputPath')
    if (taskId) task = { id: taskId, type: 'shell', description: said('description') || said('command'), ...(output && { output }) }
  } else if (tool === 'Monitor') {
    const taskId = id('taskId')
    if (taskId) task = { id: taskId, type: 'monitor', description: said('description') || said('command') }
  } else if (tool === 'Agent' && result.status === 'async_launched') {
    const agentId = id('agentId')
    if (agentId) task = { id: agentId, type: 'subagent', description: said('description') }
  } else if ((tool === 'Agent' || tool === 'Workflow') && typeof result.status === 'string') {
    const taskId = id('taskId')
    if (taskId) task = { id: taskId, type: tool === 'Agent' ? 'remote agent' : 'workflow', description: said('description') }
  }
  return task
}

// The task a TaskStop call stopped, by id: its result names it, where the
// call may have used an agent's name.
export function taskStopped(tool: string, result: unknown): string | undefined {
  return tool === 'TaskStop' && isObject(result) && typeof result.task_id === 'string' ? result.task_id : undefined
}

// A task's notification as Claude Code composes it, up to its status. The
// text it carries (a summary, an agent's report) comes after that; a
// monitor's event has no status, and the monitor runs on.
const NOTIFICATION = /^<task-notification>\s*<task-id>([^<]+)<\/task-id>\s*(?:<([a-z-]+)>[^<]*<\/\2>\s*)*<status>(\w+)<\/status>/
const ENDS = new Set(['completed', 'failed', 'stopped', 'killed'])

// The ids of the tasks whose end `rows`, lines of the transcript, record:
// each is a `queue-operation` row holding the notification, written as the
// task ends, also while no turn runs or can.
export function endedIn(rows: string): Set<string> {
  const ended = new Set<string>()
  for (const line of rows.split('\n')) {
    let row: unknown
    try {
      row = JSON.parse(line)
    } catch {
      // The empty last line, or a row the read cut: not one to go by.
      continue
    }
    if (!isObject(row) || row.type !== 'queue-operation' || typeof row.content !== 'string') continue
    const match = NOTIFICATION.exec(row.content)
    if (match?.[1] !== undefined && ENDS.has(match[3] ?? '')) ended.add(match[1])
  }
  return ended
}

// The shell pipeline over "$f", the transcript, that prints the rows naming
// one of `ids`; undefined where none is an id Claude Code gives. A
// transcript with no such row is no failure.
export function endRowsCommand(ids: readonly string[]): string | undefined {
  const named = ids.filter(id => /^[\w-]+$/.test(id)).map(id => `-e '<task-id>${id}</task-id>'`)
  if (named.length === 0) return undefined
  return `grep -F '"type":"queue-operation"' "$f" | { grep -F ${named.join(' ')} || [ $? -eq 1 ]; }`
}

// A watch: work that only waits for or reports on something else (a Monitor
// on a log or a condition, the watch Claude Code keeps on a published
// artifact). It never ends by itself, so a switch that waited for one never
// happened (2026-11-22: a move sat queued behind three artifact watches), and
// ending it loses nothing: it is started again. What it watches, a shell or a
// subagent, is listed as work of its own and still holds a switch.
export function isWatch(task: Task): boolean {
  return task.type === 'monitor'
}

// The tasks ending the process would cost something: all but the watches.
export function working(tasks: readonly Task[]): Task[] {
  return tasks.filter(task => !isWatch(task))
}

// `1 watch`, `2 watches`
export function describeWatches(watches: readonly Task[]): string {
  return `${watches.length} watch${watches.length === 1 ? '' : 'es'}`
}

// `shell "npm test"`, or `monitor m1` for one with no description.
export function nameTask(task: Task): string {
  return task.description ? `${task.type} "${task.description}"` : `${task.type} ${task.id}`
}

// `2 background tasks (subagent "scout", shell "npm test")`
export function describeTasks(tasks: readonly Task[]): string {
  const names = tasks.map(nameTask)
  return `${tasks.length} background task${tasks.length === 1 ? '' : 's'} (${names.join(', ')})`
}
