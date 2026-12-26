// Background work started through `cca job run` (libexec/cca-job) runs
// outside the Claude Code process, under a supervisor of its own. The shell
// Claude Code tracks only follows it and prints its output, so ending that
// shell for a restart or a move loses nothing, as long as a `keep` file is in
// the job's folder first: without one, the supervisor takes the follower's
// end for a TaskStop and stops the work.
import type { EngineInterface } from 'claude-code'
import { nameTask, type Task } from './background'
import { run } from './context'

// A job, from the first line `cca job run` and `cca job attach` print:
// `cca job <id> <folder>`.
export type Job = { id: string; dir: string }

export function parseHeader(line: string): Job | undefined {
  const match = /^cca job ([\w.-]+) (\/\S.*)$/.exec(line.trim())
  return match === null ? undefined : { id: match[1] ?? '', dir: match[2] ?? '' }
}

// The job a background shell follows, read from the first line of its
// output; undefined for any other shell, or one whose output is unreadable.
export async function jobOf($: EngineInterface, task: Task): Promise<Job | undefined> {
  if (task.type !== 'shell' || task.output === undefined) return undefined
  const read = await run($, ['head', '-n', '1', task.output])
  return read.exitCode === 0 ? parseHeader(read.stdout) : undefined
}

// The job each task in `tasks` follows, by task id.
export async function jobsOf($: EngineInterface, tasks: readonly Task[]): Promise<Map<string, Job>> {
  const jobs = new Map<string, Job>()
  for (const task of tasks) {
    const job = await jobOf($, task)
    if (job !== undefined) jobs.set(task.id, job)
  }
  return jobs
}

// Leaves each job running when its follower is stopped, and returns those it
// kept. A job removes its folder once its follower has printed its end, so
// one without a folder has ended and has nothing to keep. Throws when the
// keep file of one that is there cannot be written: stopping the follower
// then would stop the work.
export async function keepJobs($: EngineInterface, jobs: Iterable<Job>): Promise<Job[]> {
  const kept: Job[] = []
  for (const job of jobs) {
    const made = await run($, ['touch', `${job.dir}/keep`])
    if (made.exitCode === 0) kept.push(job)
    else if (await $.fs.exists(job.dir)) throw new Error(`could not keep cca job ${job.id}: ${made.stderr.trim()}`)
  }
  return kept
}

// A task as the reopened conversation is told of it: a job's follower says
// the work runs on and how to follow it again, or, for a job not among
// `kept`, that it has ended and where its output is.
export function nameStopped(task: Task, job: Job | undefined, kept: readonly Job[]): string {
  if (job === undefined) return nameTask(task)
  if (!kept.includes(job)) return `${nameTask(task)}, which has ended (its output is in ${task.output})`
  return `${nameTask(task)}, whose work still runs as cca job ${job.id} (follow it again with a background Bash call of \`cca job attach ${job.id}\`)`
}
