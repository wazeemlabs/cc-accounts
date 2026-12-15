// Gives a conversation the session binds in place (/resume in the session)
// to the account the session runs on, before Claude Code loads it
// (hooks/own.py). cca does the same for `--resume <id>` before it starts
// Claude Code, but a conversation picked in a running session never passes
// through cca: one started on another account then stopped at "This session
// belongs to another account" at its first message (2026-12-15).
import type { EngineInterface, On } from 'claude-code'
import { configFileOf } from './accounts'
import { context, describeError, run, type Context } from './context'
import { transcriptArgs } from './prune'

export function ownArgv(pluginRoot: string, ctx: Context, config: string, session: string): string[] {
  return ['python3', `${pluginRoot}/hooks/own.py`, ...transcriptArgs(ctx), '--config', config, '--session', session]
}

// Gives conversation `id` to this session's account. A failure is reported
// and the load goes on; Claude Code then asks whether to change login or
// copy the conversation, as it would without cc-accounts.
async function give($: EngineInterface, id: string): Promise<void> {
  const ctx = await context($)
  // Not run by cca, or on no account it knows: Claude Code's own rules stand.
  if (ctx?.current === undefined) return
  const done = await run($, ownArgv($.plugin.root, ctx, configFileOf(ctx.current, ctx.home), id))
  if (done.exitCode !== 0) {
    $.ui.log(`could not give conversation ${id} to account ${ctx.current.name} (${done.stderr.trim() || `exit ${done.exitCode}`}); Claude Code may ask to change login or copy it.`)
  } else if (done.stdout.trim() !== '') {
    $.ui.log(`conversation ${id} now belongs to account ${ctx.current.name}.`, { to: 'debug' })
  }
}

export function registerOwn(on: On): void {
  // `messages` is a rewind of the running conversation, which is already
  // this account's; an absent id is a new conversation.
  on('session.load', async ($, e, next) => {
    if (e.id !== undefined && e.messages === undefined && e.id !== (await $.session.id())) await give($, e.id)
    return next(e)
  }).catch(($, e, next) => {
    // A failure after the load began is Claude Code's, and replays as it settled.
    if (next.called) return next(e)
    $.ui.log(`could not give conversation ${e.id} to this account (${describeError(next.error)}); Claude Code may ask to change login or copy it.`)
    return next(e)
  })
}
