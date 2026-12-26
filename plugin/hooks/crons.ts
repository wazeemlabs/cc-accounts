// A session's scheduled prompts survive a move or a restart (0.45.0).
//
// Claude Code 2.1.341 ends a process that holds session-only scheduled prompts
// (CronCreate, ScheduleWakeup, /loop) with a "Background work is running"
// dialog: stop them, move the conversation to a background session under a
// new id, or stay. A move then waited for a person, a background copy forked
// the conversation (2026-12-10), and stopping them lost them for good; the
// resume set none again. CLAUDE_CODE_DISABLE_BG_EXIT_HANDOFF changes none of
// it (live check, 2026-12-10).
//
// So before the exit the plugin lists them (CronList), writes them to
// <root>/crons/<session>.json (mode 600) and deletes them, so the exit asks
// nothing. Claude Code's resume then sets them again from the transcript,
// under their old ids. The reopened process checks (CronList) and sets
// itself (CronCreate) any it did not, as after a crash, and then tells the
// conversation their new ids. The file goes once all are set, so a
// crash between the delete and the restore loses nothing: the next start
// reads it. A job already listed is not set twice. A one-shot whose time
// passed during the move is set for the next minute, so it fires once,
// unless the resume set the others again, which means it fired it; a
// recurring one keeps its schedule.
import type { EngineInterface } from 'claude-code'
import { builtInTools, describeError } from './context'
import { ensurePrivateDir, readJson, removeFile, writePrivate } from './private'

export type SavedCron = { cron: string; prompt: string; recurring: boolean; nextFireAt?: number }
export type RestoredCron = { id: string; schedule: string; prompt: string; due: boolean }

const dirOf = (root: string) => `${root}/crons`
export const cronsFile = (root: string, sessionId: string) => `${dirOf(root)}/${sessionId}.json`

// How a cron tool answered: its result, or why it did not.
async function callTool<T>($: EngineInterface, call: Parameters<EngineInterface['tool']['call']>[0]): Promise<T> {
  const answer = await $.tool.call(call)
  if ('deny' in answer && answer.deny !== undefined) throw new Error(`${call.tool} was refused: ${answer.deny}`)
  if (answer.isError === true) throw new Error(`${call.tool} failed: ${answer.text ?? ''}`.trim())
  return answer.result as T
}

type Listed = { id: string; cron: string; prompt: string; recurring?: boolean; nextFireAt?: number }

async function listCrons($: EngineInterface): Promise<Listed[]> {
  return (await callTool<{ jobs: Listed[] }>($, { tool: 'CronList' })).jobs
}

// Whether a failed CronList only means that this session cannot schedule: it
// was started without the tool. Asked after a failure alone, so a list that
// misses the tool never leaves a prompt unsaved.
async function cannotSchedule($: EngineInterface): Promise<boolean> {
  return !(await builtInTools($)).includes('CronList')
}

// Writes the session's scheduled prompts down and deletes them; the count
// saved. A job whose delete fails stays set, and the restore will not set it
// twice. Nothing scheduled writes nothing.
export async function saveCrons($: EngineInterface, root: string, sessionId: string): Promise<number> {
  const jobs = await listCrons($).catch(async (error: unknown) => {
    if (await cannotSchedule($)) return []
    throw error
  })
  if (jobs.length === 0) return 0
  const saved: SavedCron[] = jobs.map(job => ({
    cron: job.cron,
    prompt: job.prompt,
    // CronList gives the flag for a recurring job alone (2.1.341).
    recurring: job.recurring === true,
    ...(job.nextFireAt !== undefined && { nextFireAt: job.nextFireAt }),
  }))
  await ensurePrivateDir($, dirOf(root))
  await writePrivate($, cronsFile(root, sessionId), saved)
  for (const job of jobs) {
    await callTool($, { tool: 'CronDelete', id: job.id }).catch((error: unknown) => {
      $.ui.log(`could not delete scheduled prompt ${job.id} before the move (${describeError(error)}); the exit may ask about it.`)
    })
  }
  return saved.length
}

// The cron of a one-shot for the minute after `now`, in local time as
// CronCreate reads it.
export function nextMinuteCron(now: number): string {
  const at = new Date(now + 60_000)
  return `${at.getMinutes()} ${at.getHours()} ${at.getDate()} ${at.getMonth() + 1} *`
}

// Whether `set` is `job` set again: the same prompt and flag, and the same
// cron, except for a one-shot that came due, which was set for another minute.
const same = (job: SavedCron, due: boolean, set: Listed) =>
  job.prompt === set.prompt && job.recurring === (set.recurring === true) && (due || job.cron === set.cron)

// Sets again the scheduled prompts this conversation's file holds, each one
// not set already, and removes the file once all are. The file is rewritten
// after each, so a crash midway sets none twice.
export async function restoreCrons($: EngineInterface, root: string, sessionId: string): Promise<RestoredCron[]> {
  const file = cronsFile(root, sessionId)
  const saved = await readJson<SavedCron[]>($, file, [])
  if (saved.length === 0) {
    if (await $.fs.exists(file)) await removeFile($, file)
    return []
  }
  const listed = await listCrons($)
  const now = await $.clock.now()
  const isDue = (job: SavedCron) => !job.recurring && job.nextFireAt !== undefined && job.nextFireAt <= now
  // Claude Code's resume sets the prompts again itself from the transcript,
  // which never saw the plugin's deletes (live check, 2026-12-10), before
  // this runs. When it did, a due one-shot it does not list has fired
  // already, and is not set a second time.
  const resumed = saved.some(job => listed.some(set => same(job, isDue(job), set)))
  const restored: RestoredCron[] = []
  const left = [...saved]
  for (const job of saved) {
    const due = isDue(job)
    if (!listed.some(set => same(job, due, set)) && !(due && resumed)) {
      const made = await callTool<{ id: string; humanSchedule: string }>($, {
        tool: 'CronCreate',
        cron: due ? nextMinuteCron(now) : job.cron,
        prompt: job.prompt,
        recurring: job.recurring,
      })
      restored.push({ id: made.id, schedule: made.humanSchedule, prompt: job.prompt, due })
    }
    left.shift()
    if (left.length > 0) await writePrivate($, file, left)
  }
  await removeFile($, file)
  return restored
}

// The note the reopened conversation reads with its follow-up.
export function restoredText(restored: readonly RestoredCron[]): string | undefined {
  if (restored.length === 0) return undefined
  const clip = (prompt: string) => (prompt.length > 120 ? `${prompt.slice(0, 117)}...` : prompt)
  const lines = restored.map(job =>
    `- ${job.id}: ${job.schedule}${job.due ? ' (came due while the session was away; fires within the minute)' : ''}: ${clip(job.prompt)}`)
  return `[cc-accounts] This session's scheduled prompts were taken off before the move, so the exit would not stop them, and are set again under new ids (CronList shows them):\n${lines.join('\n')}`
}

// Run at the start of a process cca started, not awaited by it, and by a
// switch whose exit failed: what the
// conversation's file held is set again, and only then is the conversation
// told which, or why not, in a prompt of the plugin's that joins the turn
// running then (the follow-up's) or starts one. Never rejects.
export async function restoreAndTell($: EngineInterface, root: string, sessionId: string): Promise<void> {
  let note: string | undefined
  try {
    const restored = await restoreCrons($, root, sessionId)
    if (restored.length > 0) $.ui.log(`set ${restored.length} scheduled prompt${restored.length === 1 ? '' : 's'} of this session again: ${restored.map(job => job.id).join(', ')}.`)
    note = restoredText(restored)
  } catch (error) {
    const why = describeError(error)
    $.ui.log(`could not set this session's scheduled prompts again (${why}); the next start tries again.`)
    note = `[cc-accounts] This session's scheduled prompts could not be set again after the move (${why}). They are listed in ${cronsFile(root, sessionId)}; the next start of this session tries again.`
  }
  if (note === undefined) return
  await $.prompt.submit({ text: note, wait: false }).catch((error: unknown) => {
    $.ui.log(`could not tell the conversation about its scheduled prompts (${describeError(error)}).`)
  })
}
