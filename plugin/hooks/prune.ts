// Keeps transcripts small (hooks/prune.py): each drops the conversation from
// before its compaction before last, its request log once idle, and every image
// but its newest few. A session
// prunes, at its start, every transcript that changed since the last look,
// and after it compacts, its own: it asks at every turn's end, and prune.py
// looks in the transcript for a compaction since its last look
// (prune-tails.json), as a session is not told of its compactions where an
// organization's plugin sends session.compact past a person's plugins. The
// prune runs as a child of the session, which never waits for it; one runs
// at a time on the machine, under a lock. CCA_PRUNE=off turns it off.
import type { EngineInterface } from 'claude-code'
import { describeError, type Context } from './context'

export type PruneTarget = { all: true } | { session: string }

// The transcripts a rewrite works on, and the lock every rewrite holds:
// the prune and own.py (a move's hand-over) take the same ones.
export function transcriptArgs(ctx: Context): string[] {
  return ['--projects', `${ctx.shared}/projects`, '--lock', `${ctx.root}/prune.lock`]
}

export function pruneArgv(pluginRoot: string, ctx: Context, target: PruneTarget): string[] {
  return [
    'python3', `${pluginRoot}/hooks/prune.py`,
    ...transcriptArgs(ctx),
    '--state', `${ctx.root}/prune-state.json`,
    '--since', `${ctx.root}/prune-tails.json`,
    ...('all' in target ? ['--all'] : ['--session', target.session]),
  ]
}

// Starts a line of prune.py's output that names a conversation compacted
// since its last look (COMPACTED there); every other line names a transcript
// shrunk.
const COMPACTED = 'compacted: '

// What a prune found: whether the session's own conversation was compacted
// since the last look, which refresh.ts restarts the session for.
export type Pruned = { compacted: boolean }

// Starts a prune and resolves when it has ended. It reports what it shrank
// and any failure itself, and never rejects, so a caller need not wait.
export async function prune($: EngineInterface, ctx: Context, target: PruneTarget): Promise<Pruned> {
  let compacted = false
  try {
    if ((await $.env.get('CCA_PRUNE')) === 'off') {
      $.ui.log('transcripts are not pruned (CCA_PRUNE=off).', { to: 'debug' })
      return { compacted }
    }
    const child = $.process.spawn({ argv: pruneArgv($.plugin.root, ctx, target), cwd: '/' })
    let errors = ''
    // The child prints a line per transcript shrunk; a piece of its output
    // can end mid-line.
    let pending = ''
    let shrunk = 0
    for await (const { stream, text } of child) {
      if (stream === 'stderr') {
        errors += text
        continue
      }
      const lines = (pending + text).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines.filter(line => line !== '')) {
        if (line.startsWith(COMPACTED)) {
          compacted = true
          continue
        }
        shrunk += 1
        $.ui.log(`pruned ${line}`, { to: 'debug' })
      }
    }
    const { code, signal } = await child.result
    if (shrunk > 0) $.ui.log(`pruned ${shrunk} transcript${shrunk === 1 ? '' : 's'} to save space; the debug log lists them.`)
    // Ended by SIGTERM, as a reload of the plugin ends it: the transcript it
    // worked on stays whole, and the next sweep finds what it left.
    if (code === 143 || signal === 'SIGTERM') {
      $.ui.log('a transcript prune was stopped; the next session start carries on.', { to: 'debug' })
    } else if (code !== 0) {
      const why = errors.trim() || (signal === null ? `exit ${code}` : `ended by ${signal}`)
      $.ui.log(`could not prune transcripts (${why}).`)
    }
  } catch (error) {
    $.ui.log(`could not prune transcripts (${describeError(error)}).`)
  }
  return { compacted }
}

