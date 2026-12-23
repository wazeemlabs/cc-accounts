// Gives a conversation the session binds in place (/resume in the session)
// to the account the session runs on (hooks/own.py). cca does the same for
// `--resume <id>` before it starts Claude Code, but a conversation picked in
// a running session never passes through cca: one started on another account
// then stopped at "This session belongs to another account" (2026-12-15).
//
// The hand-over cannot ride the load it hears. `/resume <id>` and the picker
// read the conversation, its owner included, before they raise
// `session.load`, and the load then writes that owner back as a new row: the
// rows own.py had just given away were outvoted and the dialog came up
// anyway (2026-12-19, 2.1.353). So a load whose conversation own.py changed is
// vetoed, and the same id is loaded again once the session is idle; that
// load reads the file as it is now and goes through. It is the plugin's own,
// so the engine does not raise it to this hook again (re-entry).
import type { EngineInterface, On } from 'claude-code'
import { configFileOf } from './accounts'
import { context, describeError, run, type Context } from './context'
import { transcriptArgs } from './prune'

export function ownArgv(pluginRoot: string, ctx: Context, config: string, session: string): string[] {
  return ['python3', `${pluginRoot}/hooks/own.py`, ...transcriptArgs(ctx), '--config', config, '--session', session]
}

// Gives conversation `id` to this session's account; true when own.py
// rewrote its owner rows. A failure is reported and the load goes on;
// Claude Code then asks whether to change login or copy the conversation, as
// it would without cc-accounts.
async function give($: EngineInterface, id: string): Promise<boolean> {
  const ctx = await context($)
  // Not run by cca, or on no account it knows: Claude Code's own rules stand.
  if (ctx?.current === undefined) return false
  const done = await run($, ownArgv($.plugin.root, ctx, configFileOf(ctx.current, ctx.home), id))
  if (done.exitCode !== 0) {
    $.ui.log(`could not give conversation ${id} to account ${ctx.current.name} (${done.stderr.trim() || `exit ${done.exitCode}`}); Claude Code may ask to change login or copy it.`)
    return false
  }
  if (done.stdout.trim() === '') return false
  $.ui.log(`conversation ${id} now belongs to account ${ctx.current.name}.`, { to: 'debug' })
  return true
}

// A conversation given to this account whose load was vetoed, waiting for
// the session to go idle to be loaded again.
export type Handover = { id: string | undefined }

// Loads the conversation `handover` holds, once, if the session is idle: a
// load under a turn, a dialog or the command that asked for it is refused
// (2.1.353), and `/resume` holds the session busy until it ends. A load that
// does not go through is said, with what to do.
async function reloadIfIdle($: EngineInterface, handover: Handover): Promise<void> {
  const id = handover.id
  if (id === undefined || (await $.session.info()).state?.status !== 'idle' || handover.id !== id) return
  handover.id = undefined
  const failed = (why: string) => $.ui.log(`conversation ${id} was given to this account but did not open (${why}). Run /resume ${id} to open it.`)
  try {
    const loaded = await $.session.load({ id })
    if (loaded.skip !== undefined) failed(loaded.skip)
  } catch (error) {
    failed(describeError(error))
  }
}

// What the vetoed load's notice reads.
export const HANDED_OVER = 'giving this conversation to this account; it opens in a moment'

// A main-loop turn the person started before the reload ran has moved on:
// the conversation is said to be theirs to open, and is not swapped in under
// them when the turn ends. register.ts's turn.start hook calls it, the one
// hook of the module on that event.
export function forgetHandover($: EngineInterface, handover: Handover): void {
  const id = handover.id
  if (id === undefined) return
  handover.id = undefined
  $.ui.log(`conversation ${id} was given to this account; run /resume ${id} to open it.`)
}

// The session went idle (register.ts's session.state hook): a conversation
// waiting to be loaded again is.
export async function idleForHandover($: EngineInterface, handover: Handover): Promise<void> {
  if (handover.id !== undefined) await $.clock.after(0, () => reloadIfIdle($, handover))
}

export function newHandover(): Handover {
  return { id: undefined }
}

// Registers the hand-over on `handover`, which register.ts also passes to
// forgetHandover at each main-loop turn's start.
export function registerOwn(on: On, handover: Handover): void {
  // `messages` is a rewind of the running conversation, which is already
  // this account's; an absent id is a new conversation.
  on('session.load', async ($, e, next) => {
    const id = e.id
    if (id !== undefined && e.messages === undefined && id !== (await $.session.id()) && (await give($, id))) {
      handover.id = id
      // A load raised while the session is idle (a plugin's) gets no
      // change of state to wait for.
      await $.clock.after(0, () => reloadIfIdle($, handover))
      return { skip: HANDED_OVER }
    }
    return next(e)
  }).catch(($, e, next) => {
    // A failure after the load began is Claude Code's, and replays as it settled.
    if (next.called) return next(e)
    $.ui.log(`could not give conversation ${e.id} to this account (${describeError(next.error)}); Claude Code may ask to change login or copy it.`)
    return next(e)
  })
}
