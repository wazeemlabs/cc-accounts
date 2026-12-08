// Whether a session's background shells only wait (a dev server between
// requests, a `tail -f`, a sleep before a check) or work (a build, a render,
// a download): a restart after compaction may end the first kind and ask the
// reopened conversation to start them again, never the second.
//
// A shell waits when both hold: its output file (the tool call that started
// it names it) has not changed for
// QUIET_MS, and every process under the Claude Code process used under
// IDLE_CPU_S of CPU over IDLE_SAMPLE_MS. Output alone would take a render
// that prints nothing for minutes for idle; CPU alone, a server that just
// answered. A shell whose output file is not known or cannot be read (one
// started before the plugin loaded, or listed only by the Stop hook) is taken
// as working.
import type { EngineInterface } from 'claude-code'
import type { Task } from './background'

export const QUIET_MS = 10 * 60_000
export const IDLE_SAMPLE_MS = 10_000
export const IDLE_CPU_S = 0.2

// ps's cumulative CPU time, `[[dd-]hh:]mm:ss[.ss]`, in seconds; NaN for
// anything else.
export function cpuSeconds(time: string): number {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(time.trim())
  if (match === null) return Number.NaN
  const [, days, hours, minutes, seconds] = match
  return Number(days ?? 0) * 86_400 + Number(hours ?? 0) * 3_600 + Number(minutes) * 60 + Number(seconds)
}

// The CPU seconds each process under `root` has used, from
// `ps -axo pid=,ppid=,time=`; root itself is left out (its own CPU is the
// session's, not its shells').
export function treeCpu(table: string, root: string): Map<string, number> {
  const children = new Map<string, string[]>()
  const cpu = new Map<string, number>()
  for (const line of table.split('\n')) {
    const [pid, ppid, time] = line.trim().split(/\s+/)
    if (pid === undefined || ppid === undefined || time === undefined) continue
    const siblings = children.get(ppid)
    if (siblings === undefined) children.set(ppid, [pid])
    else siblings.push(pid)
    cpu.set(pid, cpuSeconds(time))
  }
  const tree = new Map<string, number>()
  const queue = [...(children.get(root) ?? [])]
  for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
    tree.set(pid, cpu.get(pid) ?? Number.NaN)
    queue.push(...(children.get(pid) ?? []))
  }
  return tree
}

// What the tree used between two samples: a process in the second alone
// counts whole, one that ended between them is not taken off.
export function cpuUsed(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): number {
  let used = 0
  for (const [pid, seconds] of after) used += Math.max(0, seconds - (before.get(pid) ?? 0))
  return used
}

async function sampleCpu($: EngineInterface, root: string): Promise<Map<string, number>> {
  const listed = await $.process.run(['ps', '-axo', 'pid=,ppid=,time='])
  if (listed.exitCode !== 0) throw new Error(`ps failed: ${listed.stderr.trim()}`)
  return treeCpu(listed.stdout, root)
}

// Whether every shell in `shells` only waits. `root`: the Claude Code
// process's pid.
export async function shellsWait($: EngineInterface, shells: readonly Task[], root: string): Promise<boolean> {
  const now = await $.clock.now()
  for (const shell of shells) {
    if (shell.output === undefined) return false
    // Unreadable (gone, refused): taken as working, as said above.
    const stat = await $.fs.stat(shell.output).catch(() => undefined)
    if (stat?.kind !== 'file' || now - stat.mtimeMs < QUIET_MS) return false
  }
  const before = await sampleCpu($, root)
  await $.clock.sleep(IDLE_SAMPLE_MS)
  // NaN (a time ps wrote in another form) is not idle.
  return cpuUsed(before, await sampleCpu($, root)) < IDLE_CPU_S
}
