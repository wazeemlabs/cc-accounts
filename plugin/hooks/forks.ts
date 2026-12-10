// Whether the process before this one handed the conversation to a
// background copy as it ended (0.44.0).
//
// Claude Code 2.1.341 ends a process that holds session-only scheduled
// prompts by handing the conversation to a background session under a new
// id: it writes a `continued-in` row naming that id, and the copy keeps
// running. cca reopens the conversation itself after a move or a restart, so
// two live copies then answered the same messages and did the same work
// (2026-12-10). The hand-off is a choice in the dialog the exit shows while
// such prompts are set; since 0.45.0 a move takes them off first, so the
// exit shows none (crons.ts). This check says so loudly if a copy appears
// anyway: it never ends the copy, which may hold work of its own.
import type { EngineInterface } from 'claude-code'
import { context, runOnTranscript } from './context'
import { liveSessions } from './inbox'

// A hand-off this recent belongs to the exit that just reopened us.
export const FORK_MS = 15 * 60_000

export type Fork = { sessionId: string; at: number }

// The last `continued-in` row of the transcript, from its JSON line.
export function forkOf(line: string): Fork | undefined {
  try {
    const row = JSON.parse(line) as { type?: unknown; continuedInSessionId?: unknown; timestamp?: unknown }
    if (row.type !== 'continued-in' || typeof row.continuedInSessionId !== 'string' || typeof row.timestamp !== 'string') return undefined
    const at = Date.parse(row.timestamp)
    return Number.isNaN(at) ? undefined : { sessionId: row.continuedInSessionId, at }
  } catch {
    // Not a row: a transcript with no hand-off prints nothing.
    return undefined
  }
}

export async function checkFork($: EngineInterface): Promise<void> {
  const ctx = await context($)
  if (ctx === undefined) return
  const { exitCode, stdout, stderr } = await runOnTranscript(
    $,
    ctx.shared,
    await $.session.id(),
    `grep -h '"type":"continued-in"' "$f" | tail -n 1`,
  )
  if (exitCode !== 0) throw new Error(stderr.trim())
  const fork = forkOf(stdout.trim())
  if (fork === undefined || (await $.clock.now()) - fork.at > FORK_MS) return
  const socket = (await liveSessions($, ctx.shared)).bySession.get(fork.sessionId)
  if (socket === undefined) return
  $.ui.log(
    `as the last process of this conversation ended, Claude Code also handed it to background session ${fork.sessionId} (uds:${socket}), which is still running, so two copies answer the same work. \`claude agents\` lists it; cc-accounts leaves it running.`,
  )
}
