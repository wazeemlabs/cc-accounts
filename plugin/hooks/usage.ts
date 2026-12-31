// How full each account's rate-limit windows are, and which account a
// session should move to when its own is nearly spent. Pure: balance.ts does
// the reading and writing.
//
// Every session writes the readings its responses carry (the five-hour and
// weekly windows, as the status line has them) to usage/<account>.json, so
// each session also knows the accounts it is not on. An account with no
// session yet has no reading, and counts as unused until one reports.

import { artifactsText, type Published } from './artifacts'
import { browserText, PAGES_TEXT } from './browser'

export type Window = { percentUsed: number; resetsAt?: string }

export type Reading = { account: string; at: number; windows: Record<string, Window> }

// One account a session could move to: its last reading, the summed weights
// of the live sessions already on it (`load`: each counts by its project's
// priority, 1 unless set), how big its plan is in Max 5x plans (`units`),
// after an API call on it failed for a reason of the account's, until
// when sessions keep off it (`blockedUntil`), and whether the person keeps it
// spare (`spare`, spare.ts), with the weekly percentage it stops at (`cap`).
export type Candidate = {
  name: string
  reading: Reading | undefined
  load: number
  units: number
  blockedUntil?: number
  spare?: boolean
  cap?: number
  // In another organization than the conversation's account: no conversation
  // moves there by itself (accounts.ts, barred), whatever room it has.
  barred?: boolean
}

const HOUR_MS = 3_600_000

// The thresholds, in percent of a window. A session leaves its account at the
// end of a turn once a window reaches `leave`. Once one reaches `yieldAt`, a
// session leaves to make room for a heavier one (a project of higher
// priority) on the same account. A planned move goes only to an account whose
// windows are all below `take`, preferring the one whose week resets first,
// then among weeks resetting together the one with the most room after
// counting `perSession` points for each unit of load already on it, divided
// by its plan size, so that sessions leaving one account together spread out
// and keep off the accounts where heavier ones run. A session
// whose turn was already stopped takes any account below `leave`: any room
// beats none. A turn that ended on an API error with a window at `limit` or
// more was stopped by the limit. An account whose API call failed for a
// reason of its own is skipped for a while (`blockMsOf`). A planned move is not made when
// the full window resets within `resetGraceMs`: a move costs the new account
// the whole context uncached, and a limit hit before the reset still moves.
// Room an account's week has left is lost when the week resets, so among the
// accounts with room the one whose week resets first is spent first, and a
// session moves to it from an account whose week resets at least `soonerMs`
// later (`soonerTarget`); the margin keeps sessions from moving for an
// hour's difference. That move is made only to save room: when the accounts
// together are on course to spend `fillMargin` times what is left in the
// weeks ending by then, sessions leaving full accounts and new sessions fill
// the week anyway, and the move would cost the new account the whole context
// uncached for nothing (`weekAtRisk`). That preference holds only while the account's
// five-hour window can carry the sessions working on it: its use plus
// `perSession` points for each unit of their load stays below the bar
// (`hasRoom`). A session whose own account is headed past `leave` by that
// count moves to one with room (`spreadTarget`), since it is checked only at
// a turn's end and a window filled during a long turn stops the turn.
export const POLICY = {
  leave: { five_hour: 90, seven_day: 99 } as Record<string, number>,
  yieldAt: { five_hour: 75, seven_day: 95 } as Record<string, number>,
  take: { five_hour: 70, seven_day: 97 } as Record<string, number>,
  perSession: 10,
  limit: 99,
  limitBlockMs: HOUR_MS,
  refusalBlockMs: 24 * HOUR_MS,
  resetGraceMs: 15 * 60_000,
  soonerMs: 6 * HOUR_MS,
  fillMargin: 2,
}

// How long a failure keeps sessions off an account. A usage limit may clear
// at any time, so the account is tried again after an hour. A refusal does
// not clear on its own (a lost login, an organization that turned Claude
// Code off, a hold, a billing failure), so it is tried again after a day.
export function blockMsOf(error: string): number {
  return error === 'rate_limit' ? POLICY.limitBlockMs : POLICY.refusalBlockMs
}

// API errors that are the account's, as Claude Code classifies them (the
// word StopFailure carries): another account does not share them.
// `rate_limit` covers every limit, the per-model ones the readings do not show.
export const ACCOUNT_FAILURES: ReadonlySet<string> = new Set([
  'rate_limit',
  'authentication_failed',
  'oauth_org_not_allowed',
  'account_on_hold',
  'verification_required',
  'billing_error',
])

// What stopped the last turn, when a move must not wait: a window at its
// limit by the readings, or the API's classification of an account failure.
export type Stop = { window: string } | { error: string }
// How long each window runs: a reading without a reset time stops counting
// once a whole window has passed since it was taken.
const WINDOW_MS: Record<string, number> = { five_hour: 5 * HOUR_MS, seven_day: 7 * 24 * HOUR_MS }

const NAMES: Record<string, string> = { five_hour: '5-hour', seven_day: 'weekly' }

export function windowName(kind: string): string {
  return NAMES[kind] ?? kind
}

export function readingOf(
  account: string,
  at: number,
  limits: readonly { kind: string; percentUsed: number; resetsAt?: string }[],
): Reading {
  const windows: Record<string, Window> = {}
  for (const limit of limits) {
    windows[limit.kind] = limit.resetsAt === undefined
      ? { percentUsed: limit.percentUsed }
      : { percentUsed: limit.percentUsed, resetsAt: limit.resetsAt }
  }
  return { account, at, windows }
}

export function formatReading(reading: Reading): string {
  return `${JSON.stringify(reading)}\n`
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// undefined: not a reading (a partial write, another version's file).
export function parseReading(text: string): Reading | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // A file caught mid-write: the caller treats the account as unread.
    return undefined
  }
  if (!isObject(value) || typeof value.account !== 'string' || typeof value.at !== 'number') return undefined
  if (!isObject(value.windows)) return undefined
  const windows: Record<string, Window> = {}
  for (const [kind, window] of Object.entries(value.windows)) {
    if (!isObject(window) || typeof window.percentUsed !== 'number') return undefined
    windows[kind] = typeof window.resetsAt === 'string'
      ? { percentUsed: window.percentUsed, resetsAt: window.resetsAt }
      : { percentUsed: window.percentUsed }
  }
  return { account: value.account, at: value.at, windows }
}

// A window's use at `now`: 0 once it has reset since the reading.
export function percentNow(reading: Reading | undefined, kind: string, now: number): number {
  const window = reading?.windows[kind]
  if (reading === undefined || window === undefined) return 0
  if (window.resetsAt !== undefined) {
    const resets = Date.parse(window.resetsAt)
    if (!Number.isNaN(resets)) return resets <= now ? 0 : window.percentUsed
  }
  const length = WINDOW_MS[kind]
  return length !== undefined && now - reading.at >= length ? 0 : window.percentUsed
}

// `bar` on an account capped at `cap` percent of its week (spare.ts): its
// weekly line no higher than the cap.
export function capped(bar: Readonly<Record<string, number>>, cap: number | undefined): Record<string, number> {
  return cap === undefined || bar.seven_day === undefined ? { ...bar } : { ...bar, seven_day: Math.min(bar.seven_day, cap) }
}

// The window that makes a session leave its account, or undefined. `cap`:
// the account's weekly cap, when the person set one.
export function fullWindow(reading: Reading | undefined, now: number, cap?: number): string | undefined {
  const leave = capped(POLICY.leave, cap)
  return Object.keys(leave).find(kind => percentNow(reading, kind, now) >= leave[kind]!)
}

// Whether every window at or past its leave line (`cap` lowering the week's),
// or `tight` when none is, resets within the grace period: staying for one is
// no use while another stays full.
export function waitsForReset(reading: Reading | undefined, tight: string | undefined, now: number, cap?: number): boolean {
  const leave = capped(POLICY.leave, cap)
  const full = Object.keys(leave).filter(kind => percentNow(reading, kind, now) >= leave[kind]!)
  const kinds = full.length > 0 ? full : tight === undefined ? [] : [tight]
  return kinds.length > 0 && kinds.every(kind => resetsSoon(reading, kind, now))
}

// Whether `kind` resets within the grace period, so a planned move off it
// would cost more than it saves.
export function resetsSoon(reading: Reading | undefined, kind: string, now: number): boolean {
  const resetsAt = reading?.windows[kind]?.resetsAt
  if (resetsAt === undefined) return false
  const resets = Date.parse(resetsAt)
  return !Number.isNaN(resets) && resets > now && resets - now <= POLICY.resetGraceMs
}

// The window past which a lighter session makes room for a heavier one, or undefined.
export function tightWindow(reading: Reading | undefined, now: number): string | undefined {
  return Object.keys(POLICY.yieldAt).find(kind => percentNow(reading, kind, now) >= POLICY.yieldAt[kind]!)
}

// The window at its limit, or undefined.
export function windowAtLimit(reading: Reading | undefined, now: number): string | undefined {
  return Object.keys(POLICY.leave).find(kind => percentNow(reading, kind, now) >= POLICY.limit)
}

// What an account nobody has measured yet is assumed to be using: just under
// the take line, so a measured account with room wins and the unmeasured one
// is only a last resort. A reading whose window has reset is known empty.
const UNMEASURED_PERCENT = POLICY.take.five_hour! - 1

// Whether `candidate` can take a session now: open to its conversation, not
// held off after a failure, and every window below `bar`, its week below its cap too.
function fits(candidate: Candidate, now: number, bar: Readonly<Record<string, number>>): boolean {
  if (candidate.barred === true) return false
  if (candidate.blockedUntil !== undefined && now < candidate.blockedUntil) return false
  const line = capped(bar, candidate.cap)
  return Object.keys(line).every(kind => percentNow(candidate.reading, kind, now) < line[kind]!)
}

// When the account's week resets, the moment its room is lost; Infinity when
// no reading says (an account nobody has measured, a week already reset).
export function weekEnds(reading: Reading | undefined, now: number): number {
  const resetsAt = reading?.windows.seven_day?.resetsAt
  if (resetsAt === undefined) return Infinity
  const resets = Date.parse(resetsAt)
  return Number.isNaN(resets) || resets <= now ? Infinity : resets
}

// What the account's five-hour window is headed for: its use now plus
// `perSession` points for each unit of load working on it, by plan size.
// `arriving`: the weight of a session that would move there, counted too.
function projected(candidate: Candidate, now: number, arriving = 0): number {
  const used = candidate.reading === undefined ? UNMEASURED_PERCENT : percentNow(candidate.reading, 'five_hour', now)
  return used + (POLICY.perSession * (candidate.load + arriving)) / candidate.units
}

// Whether `candidate`'s five-hour window, counting the sessions already
// working on it, stays below `bar`. An account those sessions would fill
// takes no more while another has room: its week resetting first is no use
// to a session its five-hour window stops. An account nobody has measured
// shows no room: what it holds is unknown, and it stays a last resort.
// `arriving` is the weight of a session that would move there: judged
// without it, a session could arrive to a window it fills and be sent back.
export function hasRoom(candidate: Candidate, now: number, bar: Readonly<Record<string, number>>, arriving = 0): boolean {
  return candidate.reading !== undefined && projected(candidate, now, arriving) < bar.five_hour!
}

// The account to move to, or undefined when none has room below `bar`
// (POLICY.take for a planned move, POLICY.leave for a stopped turn's):
// accounts the person uses as usual before spare ones (spare.ts), whatever
// the rest of the order; then accounts whose working sessions leave room (hasRoom) before those without;
// among them the one whose week resets first, its room being lost first;
// among accounts whose weeks reset together, `preferred` if it is one of
// them, else the one with the most five-hour room after counting the load
// already on it. `arriving`: the moving session's own weight, counted on
// each candidate (0 for a new session, whose project cca does not know).
export function chooseTarget(
  current: string,
  candidates: readonly Candidate[],
  now: number,
  bar: Readonly<Record<string, number>>,
  preferred?: string,
  arriving = 0,
): string | undefined {
  let best: { name: string; spare: boolean; roomy: boolean; ends: number; first: boolean; score: number } | undefined
  for (const candidate of candidates) {
    if (candidate.name === current || !fits(candidate, now, bar)) continue
    const option = {
      name: candidate.name,
      spare: candidate.spare === true,
      roomy: hasRoom(candidate, now, bar, arriving),
      ends: weekEnds(candidate.reading, now),
      first: candidate.name === preferred,
      score: projected(candidate, now, arriving),
    }
    if (best === undefined || better(option, best)) best = option
  }
  return best?.name
}

// The account a session would move to if its conversation could leave its
// organization: named to the person, who alone can take it there.
export function barredTarget(current: string, candidates: readonly Candidate[], now: number, bar: Readonly<Record<string, number>>, arriving = 0): string | undefined {
  const others = candidates.filter(candidate => candidate.barred === true).map(candidate => ({ ...candidate, barred: false }))
  return chooseTarget(current, others, now, bar, undefined, arriving)
}

type Ranked = { spare: boolean; roomy: boolean; ends: number; first: boolean; score: number }

function better(option: Ranked, best: Ranked): boolean {
  if (option.spare !== best.spare) return !option.spare
  if (option.roomy !== best.roomy) return option.roomy
  if (option.ends !== best.ends) return option.ends < best.ends
  if (option.first !== best.first) return option.first
  return option.score < best.score
}

// Any window below this fits: what is left when no account has room.
const ANY: Readonly<Record<string, number>> = { five_hour: Infinity, seven_day: Infinity }

// The account a new session should start on, a new session being a planned
// arrival: the one a planned move would take, the default (`preferred`)
// winning among accounts whose weeks reset together; else the one a stopped
// turn would; else the default, when no account has room. A spare default
// (spare.ts) gives way then too, to the best account the person uses as
// usual, so a full week does not send new sessions to the account kept spare.
export function startAccount(preferred: string | undefined, candidates: readonly Candidate[], now: number): string | undefined {
  const chosen = chooseTarget('', candidates, now, POLICY.take, preferred) ?? chooseTarget('', candidates, now, POLICY.leave, preferred)
  if (chosen !== undefined) return chosen
  if (candidates.find(candidate => candidate.name === preferred)?.spare !== true) return preferred
  return chooseTarget('', candidates.filter(candidate => candidate.spare !== true), now, ANY) ?? preferred
}

// The points left in the account's week, a point being one percent of a
// Max 5x week: none for an account nobody has measured.
function weekRoom(candidate: Candidate, now: number): number {
  if (candidate.reading === undefined) return 0
  return Math.max(0, 100 - percentNow(candidate.reading, 'seven_day', now)) * candidate.units
}

// Whether room in `target`'s week would expire unused unless sessions are
// sent to it. `demandPerHour`: the points an hour the accounts together have
// been spending (undefined: not known, which counts as at risk). The room at
// stake is that of every account whose week ends by then and can be spent
// (not held off after a failure): they are filled in the order they end.
export function weekAtRisk(
  target: Candidate,
  candidates: readonly Candidate[],
  now: number,
  demandPerHour: number | undefined,
): boolean {
  const ends = weekEnds(target.reading, now)
  if (!Number.isFinite(ends) || weekRoom(target, now) === 0) return false
  if (demandPerHour === undefined) return true
  const others = candidates.filter(candidate => candidate.name !== target.name)
  const room = [target, ...others]
    .filter(candidate => weekEnds(candidate.reading, now) <= ends)
    .filter(candidate => candidate.blockedUntil === undefined || now >= candidate.blockedUntil)
    .reduce((sum, candidate) => sum + weekRoom(candidate, now), 0)
  return (demandPerHour * (ends - now)) / HOUR_MS < POLICY.fillMargin * room
}

// An account with room whose week resets at least POLICY.soonerMs before
// the one the session is on, which it should move to so that room is spent
// before it is lost; undefined when there is none. `arriving`: this
// session's weight, which the target must carry too. `demandPerHour`: what
// the accounts together spend, by which a week that fills anyway is left alone.
export function soonerTarget(
  current: Candidate,
  candidates: readonly Candidate[],
  now: number,
  arriving = 1,
  demandPerHour?: number,
): string | undefined {
  const target = chooseTarget(current.name, candidates, now, POLICY.take, undefined, arriving)
  const found = candidates.find(candidate => candidate.name === target)
  // Without room for this session the target's five-hour window would stop it.
  if (found === undefined || !hasRoom(found, now, POLICY.take, arriving)) return undefined
  // A spare account's room is the person's to keep: it is not lost.
  if (found.spare === true) return undefined
  if (!weekAtRisk(found, candidates, now, demandPerHour)) return undefined
  const ends = weekEnds(found.reading, now)
  // A week with no known reset loses nothing that moving would save.
  return Number.isFinite(ends) && ends + POLICY.soonerMs <= weekEnds(current.reading, now) ? target : undefined
}

// An account with room (hasRoom), which a session should move to when the
// sessions working on its own account (itself among them, counted in
// `current.load`) would fill its five-hour window: the check comes only at a
// turn's end, and a window those sessions fill during one long turn stops
// it. Undefined when its account can carry its load or no other has room.
export function spreadTarget(current: Candidate, candidates: readonly Candidate[], now: number, arriving = 1): string | undefined {
  // Before its first reading a session cannot know what its account holds.
  if (current.reading === undefined || projected(current, now) < POLICY.leave.five_hour!) return undefined
  const target = chooseTarget(current.name, candidates, now, POLICY.take, undefined, arriving)
  const found = candidates.find(candidate => candidate.name === target)
  return found !== undefined && hasRoom(found, now, POLICY.take, arriving) ? target : undefined
}

// An account the person uses as usual, with room (hasRoom), which a session
// on a spare account should move to at a turn's end; undefined when the
// session's account is not spare or no other account has room. A session that
// went to a spare account because the others were full stays until one has
// room below the take line, so it does not move back and forth.
export function spareTarget(current: Candidate, candidates: readonly Candidate[], now: number, arriving = 1): string | undefined {
  if (current.spare !== true) return undefined
  const usual = candidates.filter(candidate => candidate.spare !== true)
  const target = chooseTarget(current.name, usual, now, POLICY.take, undefined, arriving)
  const found = usual.find(candidate => candidate.name === target)
  return found !== undefined && hasRoom(found, now, POLICY.take, arriving) ? target : undefined
}

// The windows in words, to follow an account's name and `'s` in a log line:
// `5-hour window is at 46% and its weekly window at 95%`.
export function describeWindows(reading: Reading | undefined, now: number): string {
  const parts = ['five_hour', 'seven_day']
    .filter(kind => reading?.windows[kind] !== undefined)
    .map((kind, index) => {
      const figure = `${Math.round(percentNow(reading, kind, now))}%`
      return index === 0 ? `${windowName(kind)} window is at ${figure}` : `its ${windowName(kind)} window at ${figure}`
    })
  return parts.length === 0 ? 'usage is not known yet' : parts.join(' and ')
}

// `5h 42%`, for the status line and /account; '' with no reading.
export function describeUse(reading: Reading | undefined, now: number): string {
  if (reading === undefined || reading.windows.five_hour === undefined) return ''
  const week = reading.windows.seven_day === undefined ? '' : `, week ${Math.round(percentNow(reading, 'seven_day', now))}%`
  return `5h ${Math.round(percentNow(reading, 'five_hour', now))}%${week}`
}

// The status line while no switch is under way: the account, its use, how
// full the session's context window is (`context`, a percentage, once a
// response reported it), and `note` (a session that cannot move says so).
export function accountStatus(name: string, reading: Reading | undefined, now: number, note = '', context?: number): string {
  const use = describeUse(reading, now)
  return `account ${name}${use === '' ? '' : ` · ${use}`}${context === undefined ? '' : ` · context ${context}%`}${note}`
}

// What the conversation is told when it reopens on `to`, or undefined when
// it needs to be told nothing: `stop`, what stopped its last turn;
// `interrupted`, whether ending the process cut short a turn a message
// started after the switch was decided; `stopped`, the background work the
// move ended: all of it after a stop, else the watches it did not wait
// for. Scheduled wakeups need no word: Claude Code restores the session's
// own when the conversation is resumed.
export type Move = {
  from: string | undefined
  to: string
  stop: Stop | undefined
  interrupted: boolean
  stopped: readonly string[]
  // The artifacts this conversation published that `to` does not own, and
  // whether it used the browser extension: absent, none and no (artifacts.ts,
  // browser.ts).
  left?: readonly Published[]
  browser?: boolean
  // Whether it had pages open in a Playwright browser, which the move closed.
  pages?: boolean
  // A restart after compaction on the same account, not a move (refresh.ts).
  restart?: boolean
  // Messages from other sessions that reached the old process unread (inbox.ts).
  unread?: readonly string[]
}

// How the conversation is told what stopped its last turn.
function describeStop(from: string | undefined, stop: Stop): string {
  if ('window' in stop) return `The ${from} account reached its ${windowName(stop.window)} usage limit and stopped your last turn.`
  if (stop.error === 'rate_limit') return `The ${from} account reached a usage limit and stopped your last turn.`
  return `The ${from} account could not serve your last turn (${stop.error}).`
}

export function followUpText(move: Move): string | undefined {
  const parts: string[] = []
  if (move.stop !== undefined) {
    parts.push(
      `${describeStop(move.from, move.stop)} ` +
        `This conversation now runs on the ${move.to} account. Carry on from where you stopped.`,
    )
    if (move.stopped.length > 0) {
      parts.push(`The move stopped this background work, so start again whatever of it is still needed: ${move.stopped.join(', ')}.`)
    }
  } else {
    if (move.interrupted) {
      parts.push(move.restart === true
        ? 'Restarting this session after its compaction interrupted your turn. Carry on from where you stopped.'
        : `Moving this conversation to the ${move.to} account interrupted your turn. Carry on from where you stopped.`)
    }
    // A move nothing forced did not wait for the session's watches; a restart
    // also ended the shells that only waited.
    if (move.restart === true && move.stopped.length > 0) {
      parts.push(
        'This session restarted after its compaction, to free the memory it held. That ended this background work, ' +
          `which was only waiting or watching, so start again whatever of it is still needed: ${move.stopped.join(', ')}.`,
      )
    } else if (move.stopped.length > 0) {
      parts.push(
        `Moving this conversation to the ${move.to} account ended this background work, which only watches or waits, ` +
          `so start again whatever of it is still needed: ${move.stopped.join(', ')}.`,
      )
    }
  }
  // Unread messages start a turn of their own: the reopened conversation
  // has to read them.
  if (move.unread !== undefined && move.unread.length > 0) {
    parts.push(
      `${move.unread.length === 1 ? 'This message' : 'These messages'} from other sessions reached this session before it ` +
        `${move.restart === true ? 'restarted' : `moved to the ${move.to} account`} and ${move.unread.length === 1 ? 'was' : 'were'} not read yet:\n\n${move.unread.join('\n\n')}`,
    )
  }
  // Told only with a turn the move already starts: these alone start none,
  // and an Artifact call on one of them carries the same words.
  if (parts.length > 0) {
    const left = artifactsText(move.left ?? [], move.to)
    if (left !== undefined) parts.push(left)
    if (move.browser) parts.push(browserText(move.to))
    if (move.pages) parts.push(PAGES_TEXT)
  }
  return parts.length === 0 ? undefined : `[cc-accounts] ${parts.join(' ')}`
}
