import type { EngineInterface, Register, Timer } from 'claude-code'
import { afterCall } from './artifacts'
import { taskStarted, taskStopped, turnMark } from './background'
import { pagesAfter, usesBrowser } from './browser'
import { accountCommand } from './command'
import { balance, noteMeasure, recheck, showStatus, startOrDefault, WAIT_MS } from './balance'
import { context, describeError, exitOf, record, type Context } from './context'
import { remember } from './keep'
import { projectName } from './priorities'
import { forgetRefused, noteRefused, PARKED_ALLOWED, parkedFile, parkedNow, WAKE_MS, wakeParked } from './parking'
import { registerImages } from './images'
import { registerWrap } from './wrap'
import { endInbox, newQueue, pruneInboxes, registerInbox } from './inbox'
import { endOpen, followOpen, LEFT_PROCESS, newOpen, noteOpen } from './open'
import { forgetHandover, idleForHandover, newHandover, registerOwn } from './own'
import { registerRoles, startRoles } from './roles'
import { checkFork } from './forks'
import { registerPane } from './pane'
import { prune } from './prune'
import { afterRefresh, newRefresh, refreshIfDue, registerRefresh } from './refresh'
import { restoreAndTell } from './crons'
import { restore, save } from './saved'
import { carryOut, guardEnd, newState, readRecord, recordFile } from './switching'
import { parkedText, type ProjectBudget } from './budgets'
import { recordCalibration, recordSpend, weightedTokens } from './spend'
import { ownReading } from './survey'

// This session's project over its day's allowance, decided at each
// main-loop turn's end and checked again at a parked session's tool calls,
// so a turn in flight is never cut. `refused`: a tool call was refused, so
// work stopped, and a record and a check every WAKE_MS (`timer`) wake the
// session once the project is within its allowance (parking.ts); a call
// that goes through, or a new turn, means it went on and needs no wake.
type Parked = { project: ProjectBudget | undefined; refused: boolean; timer: Timer | undefined }

async function park(
  $: EngineInterface,
  ctx: Context,
  parked: Parked,
  now: number,
): Promise<Awaited<ReturnType<typeof parkedNow>>> {
  const found = await parkedNow($, ctx, await $.session.root(), now)
  const was = parked.project
  parked.project = found?.project
  if (found !== undefined && was === undefined) {
    $.ui.log(parkedText(found.project, found.plan, now))
    $.ui.status(`account ${ctx.current?.name ?? '(unknown)'} · parked: ${projectName(found.project.folder)} over budget`)
  } else if (found === undefined && was !== undefined) {
    $.ui.log(`${projectName(was.folder)} is within its budget again; this session goes on.`)
    $.ui.status(`account ${ctx.current?.name ?? '(unknown)'}`)
  }
  return found
}

// The session goes on, woken or by itself: its check stops.
function stopChecking(parked: Parked): void {
  parked.timer?.cancel()
  parked.timer = undefined
  parked.refused = false
}

// A parked session's check, every WAKE_MS: whether its project is within
// its allowance now, then every parked session woken that is, itself too.
async function check($: EngineInterface, parked: Parked): Promise<void> {
  try {
    const ctx = await context($)
    if (ctx === undefined) return
    const now = await $.clock.now()
    if ((await park($, ctx, parked, now)) === undefined) stopChecking(parked)
    await wakeParked($, ctx, now)
  } catch (error) {
    // Reported; the next check tries again.
    $.ui.log(`could not check whether this session may go on (${describeError(error)}).`)
  }
}

// A session waiting for room checks every WAIT_MS (balance.ts, recheck), from
// the turn's end that left it waiting until it moves or a turn starts.
function watchForRoom($: EngineInterface, state: ReturnType<typeof newState>, waiting: { timer: Timer | undefined }): void {
  if (state.waiting === undefined || state.pending !== undefined) {
    waiting.timer?.cancel()
    waiting.timer = undefined
    return
  }
  waiting.timer ??= $.clock.every(WAIT_MS, () => {
    recheck($, state)
      .catch((error: unknown) => {
        // Reported; the next check tries again.
        $.ui.log(`could not check whether this session can go on (${describeError(error)}).`)
      })
      .finally(() => watchForRoom($, state, waiting))
  })
}

export const register: Register = on => {
  const state = newState()
  const waiting: { timer: Timer | undefined } = { timer: undefined }
  registerPane(on, state)
  registerImages(on)
  registerWrap(on)
  const inbox = newQueue()
  registerInbox(on, inbox)
  const handover = newHandover()
  registerOwn(on, handover)
  registerRoles(on)
  // The conversation on screen, on record for `cca reopen` (open.ts).
  const open = newOpen()
  const parked: Parked = { project: undefined, refused: false, timer: undefined }
  // Whether the prune a main-loop turn's end started for this conversation
  // still runs: it can wait on the machine's lock, and turns ending meanwhile
  // would each leave another child waiting behind it.
  // `job` is that prune, which a restart after compaction waits for: the
  // reopened session reads the transcript it rewrites.
  const pruning: { job: Promise<void> | undefined } = { job: undefined }
  const refresh = newRefresh()
  registerRefresh(on, state, refresh)
  // What this process last recorded of the session's model and effort (keep.ts).
  let remembered: string | undefined

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({
      name: 'account',
      description: 'Show or switch the Claude account this session runs on',
      argumentHint: '[name [now] | default <name> | usage | title [<title> | off] | priority [<weight> [<folder>]]]',
    })
    const ctx = await context($)
    state.root = ctx?.root
    await startRoles($, ctx)
    state.interactive = e.isInteractive
    // A reload of the plugin in this process: what the last load knew stands,
    // a queued switch included, and the conversation stays recorded on its
    // target.
    const reloaded = await restore($, state, await exitOf($, await $.session.id()))
    // A probe of an account's limits keeps no conversation: nothing to
    // record, and no prune to start for one request (probe.ts).
    const probing = (await $.env.get('CCA_PROBE')) === '1'
    if (!probing) await noteOpen($, state, open)
    if (ctx?.current !== undefined && !probing) {
      if (state.pending !== undefined) {
        $.ui.status(`account ${ctx.current.name}, moving to ${state.pending.target}`)
        await $.clock.after(0, () => carryOut($, state))
      } else {
        $.ui.status(`account ${ctx.current.name}`)
        await record($, ctx, await $.session.id(), ctx.current.name)
      }
      // A process that reopened the conversation after a compaction's restart.
      if (!reloaded) await afterRefresh($)
      // Scheduled prompts a move took off, set again (crons.ts); it never
      // rejects, and the start does not wait for it.
      void restoreAndTell($, ctx.root, await $.session.id())
      // Inboxes of conversations that ended for good (inbox.ts).
      await pruneInboxes($, ctx.root).catch((error: unknown) => {
        $.ui.log(`could not remove old message inboxes (${describeError(error)}).`, { to: 'debug' })
      })
      // A copy of this conversation Claude Code left running as the last process ended (forks.ts).
      await checkFork($).catch((error: unknown) => {
        $.ui.log(`could not check for a background copy of this conversation (${describeError(error)}).`, { to: 'debug' })
      })
    }
    // A session that waited for room when the plugin reloaded waits again.
    watchForRoom($, state, waiting)
    // A refused session whose minute check a reload cancelled (or a new
    // process on a refused conversation): its check starts again.
    if (ctx !== undefined && parked.timer === undefined && (await $.fs.exists(parkedFile(ctx.root, await $.session.id())))) {
      parked.refused = true
      parked.timer = $.clock.every(WAKE_MS, () => void check($, parked))
    }
    // prune() reports its own failures and never rejects; the session does not
    // wait for it. A reload already pruned at this process's first start: one
    // update reloads every session, and each started a prune of every file.
    if (ctx !== undefined && !reloaded && !probing) void prune($, ctx, { all: true })
    return result
  }).catch(async ($, e, next) => {
    $.ui.log(`could not record this session's account (${describeError(next.error)}).`)
    return next(e)
  })

  // A main-loop turn in flight, marked in the record file so that its end
  // tells whether its Stop hook ran.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      forgetHandover($, handover)
      state.turn = true
      // A person, a wake or the resume started it: it waits for room no longer.
      state.waiting = undefined
      watchForRoom($, state, waiting)
      await save($, state)
      await noteOpen($, state, open)
      if (state.root !== undefined) await $.fs.write(recordFile(state.root, await $.session.id()), turnMark(e.turnId))
      // A person or a wake started it again: nothing is left to wake it for,
      // and a refusal in this turn writes the record again.
      if (parked.refused) {
        stopChecking(parked)
        const ctx = await context($)
        if (ctx !== undefined) await forgetRefused($, ctx, await $.session.id())
      }
    }
    return next(e)
  }).catch(async ($, e, next) => {
    // The turn is still known to run; only its mark is missing, so a
    // turn that ends without a Stop hook keeps the work listed before it.
    $.ui.log(`could not mark this turn's start (${describeError(next.error)}).`)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // Saved at once: a reload that waited for this turn starts beside this hook.
    if (e.agentId === undefined) {
      state.turn = false
      await save($, state)
    }
    const result = await next(e)
    // A subagent's turns cost the account too, and count against the budget.
    if (e.agentId !== undefined) {
      const ctx = await context($)
      // A session on a login cca does not hold spends no account's points.
      if (ctx?.current !== undefined && e.usage !== undefined) {
        await recordSpend($, ctx.root, await $.session.id(), await $.session.root(), await $.clock.now(), weightedTokens(e.usage))
      }
      return result
    }
    if (e.usage?.model !== undefined) state.answered = e.usage.model
    // A turn that ends while the process is being ended was cut short by the switch.
    if (state.ending) state.cutTurn = true
    await readRecord($, state)
    try {
      await balance($, state, e.reason === 'error')
    } catch (error) {
      // Reported, and the session stays where it is: the next turn's end checks again.
      $.ui.log(`could not check this account's usage (${describeError(error)}).`)
    }
    const ctx = await context($)
    if (ctx !== undefined) {
      try {
        const now = await $.clock.now()
        // A session on a login cca does not hold spends no account's points:
        // counted, its tokens would have no points beside them in the
        // calibration, and it would be parked as a project with no share.
        if (ctx.current !== undefined) {
          if (e.usage !== undefined) {
            await recordSpend($, ctx.root, await $.session.id(), await $.session.root(), now, weightedTokens(e.usage))
          }
          await park($, ctx, parked, now)
        }
        await wakeParked($, ctx, now)
      } catch (error) {
        // Reported; the turn's cost is uncounted and the session goes on unparked until the next turn's end.
        $.ui.log(`could not count this turn against its budget (${describeError(error)}).`)
      }
      await startOrDefault($, ctx, undefined)
      remembered = await remember($, ctx.root, remembered)
      // The transcript is pruned once the turn a compaction ran in has ended:
      // prune.py looks for one since its last look, and passes by without.
      if (pruning.job === undefined) {
        const session = await $.session.id()
        // As at the start: prune() reports its own failures and never rejects.
        // It also tells of a compaction where an organization's plugin hides
        // session.compact from this one.
        pruning.job = prune($, ctx, { session }).then(({ compacted }) => {
          pruning.job = undefined
          if (compacted) refresh.due = true
        })
      }
    }
    // A restart judged before this turn started is judged again: what it would
    // end may have started working meanwhile.
    if (state.pending?.restart !== undefined) {
      state.pending = undefined
      refresh.due = true
    }
    await save($, state)
    await noteOpen($, state, open)
    watchForRoom($, state, waiting)
    if (state.pending !== undefined) await $.clock.after(0, () => carryOut($, state))
    else {
      // A compaction in this turn, told by session.compact or by the prune:
      // the session restarts once the prune is done.
      const job = pruning.job
      await $.clock.after(0, async () => {
        await job
        await refreshIfDue($, state, refresh)
      })
    }
    return result
  }).catch(async ($, e, next) => {
    $.ui.log(`could not finish this turn's checks (${describeError(next.error)}).`)
    return next(e)
  })

  // The engine takes one hook per event from a plugin, so each feature's part
  // of these two is called from here.
  on('session.state', async ($, e, next) => {
    // Whatever this load heard of it, no turn runs in an idle session.
    if (e.status === 'idle') state.turn = false
    const result = await next(e)
    if (e.status === 'idle') await idleForHandover($, handover)
    await followOpen($, state, open)
    return result
  })

  // First the guard against a hang and what the next process reads, then the
  // engine's own end: the whole chain shares one short bound.
  on('session.end', async ($, e, next) => {
    if (LEFT_PROCESS.has(e.reason)) await guardEnd($, e.sessionId)
    await endOpen($, open, e.sessionId, e.reason)
    const result = await next(e)
    await endInbox($, inbox)
    return result
  })

  // The account's rate-limit windows moved: every session can now see them.
  // The context window's fill moved: the status line shows it.
  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    if (e.changed.includes('rateLimits')) {
      await noteMeasure($, state)
      const ctx = await context($)
      const reading = ctx?.current === undefined ? undefined : await ownReading($, ctx.current.name)
      if (ctx !== undefined && reading !== undefined) await recordCalibration($, ctx.root, reading)
    } else if (e.changed.includes('context')) {
      await showStatus($, state)
    }
    return result
  }).catch(async ($, e, next) => {
    $.ui.log(`could not save this account's usage (${describeError(next.error)}).`)
    return next(e)
  })

  // Background work started since the last Stop hook, for a turn that ends
  // without one.
  on('tool.call', async ($, e, next) => {
    if (parked.project !== undefined && !PARKED_ALLOWED.has(e.tool)) {
      const ctx = await context($)
      const now = await $.clock.now()
      const found = ctx === undefined ? undefined : await park($, ctx, parked, now)
      if (ctx !== undefined && found !== undefined) {
        if (!parked.refused) {
          parked.refused = true
          await noteRefused($, ctx, await $.session.id(), await $.session.root())
          parked.timer = $.clock.every(WAKE_MS, () => void check($, parked))
        }
        return { deny: `cc-accounts: ${parkedText(found.project, found.plan, now)}` }
      }
      if (ctx !== undefined && parked.refused) {
        stopChecking(parked)
        await forgetRefused($, ctx, await $.session.id())
      }
    }
    let answer = await next(e)
    if (e.tool === 'Artifact' && state.root !== undefined) {
      const account = (await context($))?.current?.name
      if (account !== undefined) answer = await afterCall($, state.root, account, e as unknown as Record<string, unknown>, answer)
    }
    if (usesBrowser(e.tool) && !state.browser) {
      state.browser = true
      await save($, state)
    }
    if (answer.deny === undefined && answer.isError !== true) {
      const pages = pagesAfter(state.pages, e.tool, answer.text ?? '')
      if (pages !== state.pages) {
        state.pages = pages
        await save($, state)
      }
    }
    if (answer.result !== undefined) {
      const task = taskStarted(e.tool, e as unknown as Record<string, unknown>, answer.result)
      if (task !== undefined) {
        state.tasks.set(task.id, task)
        await save($, state)
      }
      const stopped = answer.isError === true ? undefined : taskStopped(e.tool, answer.result)
      if (stopped !== undefined && state.tasks.delete(stopped)) await save($, state)
    }
    return answer
  }).catch(async ($, e, next) => {
    $.ui.log(`could not note what a ${e.tool} call started or stopped (${describeError(next.error)}).`)
    return next(e)
  })

  on('command.run', { command: 'account' }, async ($, e) => accountCommand($, e.args, state))
    .catch(($, _e, next) => ({ text: `cc-accounts: /account could not finish (${describeError(next.error)}).` }))
}
