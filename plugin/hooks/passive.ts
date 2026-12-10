// Whether a session's background shells only wait (a `tail -f`, a sleep
// before a check, a watch loop) or work (a build, a render, a download, a
// test run on another machine): a restart after compaction may end the first
// kind and ask the reopened conversation to start them again, never the
// second.
//
// A shell waits when all three hold. Every process the Bash tool's shells run
// is a program that only waits (WAITING). Its output file (the tool
// call that started it names it) has not changed for QUIET_MS. Those
// processes used under IDLE_CPU_S of CPU over IDLE_SAMPLE_MS. Output alone would take a render that prints nothing for
// minutes for idle; CPU alone, a server that just answered. A shell whose
// output file is not known or cannot be read (one started before the plugin
// loaded, or listed only by the Stop hook) is taken as working, and so are
// shells when no Bash tool shell can be found among the processes.
//
// Only the tool's shells are judged: Claude Code keeps processes of its own
// under it (git helpers that live as long as the session, caffeinate, MCP
// servers), and one of those would otherwise hold every restart.
//
// The program check is there because the other two cannot see work done
// elsewhere or written elsewhere: on 10 Dec 2026 a restart ended
// `make ci > ci.log`, whose tests ran on a remote box over ssh, so its task
// output was quiet and this Mac's CPU idle through half an hour of real work.
// A dev server, an ssh, a make or any program not listed now holds the
// restart. That costs only memory freed later; ending it could cost the work.
import type { EngineInterface } from 'claude-code'
import type { Task } from './background'
import { jobOf } from './jobs'

export const QUIET_MS = 10 * 60_000
export const IDLE_SAMPLE_MS = 10_000
export const IDLE_CPU_S = 0.2
// Programs that only wait, by the last path part of the first word of their
// command line.
// cca-job follows a cca job (jobs.ts) under the session: its work runs
// outside this process and goes on when the follower ends.
export const WAITING = new Set(['bash', 'zsh', 'sh', 'dash', 'sleep', 'tail', 'grep', 'cat', 'cca-job'])
// What the Bash tool's shell runs first: Claude Code starts every command as
// `<shell> -c source <config>/shell-snapshots/snapshot-<shell>-….sh … &&
// eval '<command>'`. Its own processes carry no such line.
export const TOOL_SHELL = '/shell-snapshots/snapshot-'

// ps's cumulative CPU time, `[[dd-]hh:]mm:ss[.ss]`, in seconds; NaN for
// anything else.
export function cpuSeconds(time: string): number {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(time.trim())
  if (match === null) return Number.NaN
  const [, days, hours, minutes, seconds] = match
  return Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3_600 + Number(minutes) * 60 + Number(seconds)
}

type Proc = { cpu: number; program: string }

// A program's name: the last path part of its command line's first word, or
// of its second where the first is an interpreter running a script, as
// `/usr/bin/perl …/libexec/cca-job run …` runs cca job.
const INTERPRETERS = new Set(['perl', 'python3', 'node'])
export function programOf(args: readonly string[]): string {
  const first = args[0]?.split('/').pop() ?? ''
  const script = args[1]
  return INTERPRETERS.has(first) && script !== undefined && script.startsWith('/') ? script.split('/').pop() ?? '' : first
}

// Each process a Bash tool shell under `root` runs, the shell included, from
// `ps -axww -o pid=,ppid=,time=,args=`: the CPU seconds it has used and its
// program's name ('' where ps gave no command line). Root itself is left out (its own CPU
// is the session's, not its shells').
export function tree(table: string, root: string): Map<string, Proc> {
  const children = new Map<string, string[]>()
  const procs = new Map<string, { cpu: number; args: string[] }>()
  for (const line of table.split('\n')) {
    const [pid, ppid, time, ...args] = line.trim().split(/\s+/)
    if (pid === undefined || ppid === undefined || time === undefined) continue
    const siblings = children.get(ppid)
    if (siblings === undefined) children.set(ppid, [pid])
    else siblings.push(pid)
    procs.set(pid, { cpu: cpuSeconds(time), args })
  }
  const found = new Map<string, Proc>()
  const queue = (children.get(root) ?? []).map(pid => ({ pid, tool: false }))
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const proc = procs.get(next.pid)
    const tool = next.tool || (proc?.args.some(arg => arg.includes(TOOL_SHELL)) ?? false)
    if (tool) found.set(next.pid, { cpu: proc?.cpu ?? Number.NaN, program: programOf(proc?.args ?? []) })
    queue.push(...(children.get(next.pid) ?? []).map(pid => ({ pid, tool })))
  }
  return found
}

// The CPU seconds each process a Bash tool shell under `root` runs has used.
export function treeCpu(table: string, root: string): Map<string, number> {
  return new Map([...tree(table, root)].map(([pid, proc]) => [pid, proc.cpu]))
}

// Whether every process of the Bash tool's shells is a program that only
// waits; false when none was found, as a shell that is running must be there.
export function onlyWaiting(procs: ReadonlyMap<string, Proc>): boolean {
  if (procs.size === 0) return false
  for (const proc of procs.values()) if (!WAITING.has(proc.program)) return false
  return true
}

// What the tree used between two samples: a process in the second alone
// counts whole, one that ended between them is not taken off.
export function cpuUsed(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): number {
  let used = 0
  for (const [pid, seconds] of after) used += Math.max(0, seconds - (before.get(pid) ?? 0))
  return used
}

async function sample($: EngineInterface, root: string): Promise<Map<string, Proc>> {
  const listed = await $.process.run(['ps', '-axww', '-o', 'pid=,ppid=,time=,args='])
  if (listed.exitCode !== 0) throw new Error(`ps failed: ${listed.stderr.trim()}`)
  return tree(listed.stdout, root)
}

const cpuOf = (procs: ReadonlyMap<string, Proc>) => new Map([...procs].map(([pid, proc]) => [pid, proc.cpu]))

// Whether every shell in `shells` only waits. `root`: the Claude Code
// process's pid.
export async function shellsWait($: EngineInterface, shells: readonly Task[], root: string): Promise<boolean> {
  const now = await $.clock.now()
  for (const shell of shells) {
    if (shell.output === undefined) return false
    // A job's follower prints the work's output as it comes: ending it loses
    // nothing however recently it wrote.
    if ((await jobOf($, shell)) !== undefined) continue
    // Unreadable (gone, refused): taken as working, as said above.
    const stat = await $.fs.stat(shell.output).catch(() => undefined)
    if (stat?.kind !== 'file' || now - stat.mtimeMs < QUIET_MS) return false
  }
  const before = await sample($, root)
  if (!onlyWaiting(before)) return false
  await $.clock.sleep(IDLE_SAMPLE_MS)
  const after = await sample($, root)
  // A program started between the samples is judged too. NaN (a time ps wrote
  // in another form) is not idle.
  return onlyWaiting(after) && cpuUsed(cpuOf(before), cpuOf(after)) < IDLE_CPU_S
}
