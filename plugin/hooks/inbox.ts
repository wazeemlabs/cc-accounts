// Messages from other sessions survive a move or a restart (0.43.0).
//
// A peer's message reaches this process through its socket, which is named
// for the process (/tmp/cc-socks/<pid>.sock), and waits in memory until the
// conversation reads it. Two ways it was lost: delivered here but unread when
// the process ended for a move or a restart, and sent after the move to the
// socket the sender had been given, which the old process no longer answers
// or, its pid reused, another session now answers.
//
// The first: every peer message is written to this conversation's inbox file
// as it arrives, and taken off once the row carrying it is stored. A move or
// a restart puts what is left into the follow-up the reopened conversation
// gets. The second, on the sending side: each `from` address a message brings
// is written down with the conversation that held it then, and a send to that
// address goes to wherever that conversation runs now, or is refused when it
// runs nowhere, never delivered to a session that took the address over.
//
// The files sit in <root>/messages (mode 700): <session>.inbox.json holds
// message text, <session>.book.json addresses and conversation ids. Message
// text is never logged. An inbox untouched for INBOX_DAYS is removed.
import type { EngineInterface, On } from 'claude-code'
import { context, describeError, run, runOnTranscript } from './context'
import { ensurePrivateDir, readJson, writePrivate } from './private'
import { titleRoute } from './roles'

export const INBOX_DAYS = 2
const READ_DOORS = new Set(['delivery', 'attachment', 'prompt', 'command'])
// id: unique within the process that kept it, for taking one back off.
export type Unread = { id: string; at: number; text: string }
// Socket path -> the conversation that answered at it when it was written down.
export type Book = Record<string, string>
export type Live = { bySocket: Map<string, string>; bySession: Map<string, string> }

// The `from` address of a cross-session delivery, from the engine's envelope.
export function fromAddress(text: string): string | undefined {
  return /<cross-session-message from="uds:([^"]+)"/.exec(text)?.[1]
}

// The text a stored row carries, its blocks' text joined.
export function rowText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(block => (typeof block === 'object' && block !== null && typeof (block as { text?: unknown }).text === 'string' ? (block as { text: string }).text : '')).join('\n')
}

// Where a send to `path` should go, given the conversation the sender met
// there (`meant`) and who runs where now: `next` as it is, `to` another
// socket, or `refuse`.
export function route(path: string, meant: string | undefined, live: Live): { next: true } | { to: string } | { refuse: string } {
  if (meant === undefined || live.bySocket.get(path) === meant) return { next: true }
  const now = live.bySession.get(meant)
  if (now !== undefined) return { to: now }
  return { refuse: `The session that answered at uds:${path} is not running now, there or anywhere else; another session may hold that address. Find the one you want by name with ListAgents.` }
}

const dirOf = (root: string) => `${root}/messages`

async function ensureDir($: EngineInterface, root: string): Promise<void> {
  await ensurePrivateDir($, dirOf(root))
}

// Who runs where now, from the session files Claude Code keeps for every
// running session (<shared>/sessions/<pid>.json), each socket checked.
export async function liveSessions($: EngineInterface, shared: string): Promise<Live> {
  const live: Live = { bySocket: new Map(), bySession: new Map() }
  const dir = `${shared}/sessions`
  if (!(await $.fs.exists(dir))) return live
  for (const entry of await $.fs.list(dir)) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    try {
      const file = JSON.parse(await $.fs.read(`${dir}/${entry.name}`)) as { sessionId?: unknown; messagingSocketPath?: unknown }
      if (typeof file.sessionId !== 'string' || typeof file.messagingSocketPath !== 'string') continue
      if (!(await $.fs.exists(file.messagingSocketPath))) continue
      live.bySocket.set(file.messagingSocketPath, file.sessionId)
      live.bySession.set(file.sessionId, file.messagingSocketPath)
    } catch {
      // A file being rewritten as it is read: that session is judged at the next send.
      continue
    }
  }
  return live
}

// Takes the message kept as `id` back off the inbox.
async function dropKept($: EngineInterface, root: string, sessionId: string, id: string): Promise<void> {
  const file = inboxFile(root, sessionId)
  const inbox = await readJson<Unread[]>($, file, [])
  await writePrivate($, file, inbox.filter(message => message.id !== id))
}

const inboxFile = (root: string, sessionId: string) => `${dirOf(root)}/${sessionId}.inbox.json`
const bookFile = (root: string, sessionId: string) => `${dirOf(root)}/${sessionId}.book.json`

// Takes every unread message off this conversation's inbox, for the follow-up
// of a move or a restart.
// The shell pipeline over "$f", the transcript, that prints its newest rows of
// the kinds a delivery leaves (deliveredRows). Tool results and the request
// log, most of a transcript, are left out, and what is left is cut below the
// 4 MiB $.process.run returns: that cut drops the end, the newest rows, and a
// message the conversation had read was then sent to it again.
const DELIVERY_ROWS =
  `grep -E '"type":"(user|attachment|queue-operation)"' "$f" | grep -vE '^[{]"type":"(api-request|call-started)|"type":"tool_result"' | tail -c 4000000`

// A row of the transcript's end that carried a delivery to the conversation,
// and when it was written.
export type Delivered = { kind: 'user' | 'taken' | 'attachment'; text: string; at: number }

// The rows of the transcript's end that carried a delivery: a user row (one
// delivered between turns), a queue record of a message taken off the queue,
// and an attachment (one delivered mid-turn). A message waiting in the queue
// is in an `enqueue` record only, so it does not count. A row with no time
// cannot be placed after a message, so it is left out.
export function deliveredRows(tail: string): Delivered[] {
  const rows: Delivered[] = []
  for (const line of tail.split('\n')) {
    if (line === '') continue
    let row: { type?: unknown; operation?: unknown; content?: unknown; timestamp?: unknown; message?: { content?: unknown }; attachment?: { prompt?: unknown } }
    try {
      row = JSON.parse(line)
    } catch {
      // The first line of a tail cut mid-row.
      continue
    }
    const at = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN
    if (Number.isNaN(at)) continue
    if (row.type === 'user') rows.push({ kind: 'user', text: rowText(row.message?.content), at })
    else if (row.type === 'attachment' && typeof row.attachment?.prompt === 'string') rows.push({ kind: 'attachment', text: row.attachment.prompt, at })
    else if (row.type === 'queue-operation' && row.operation !== 'enqueue' && typeof row.content === 'string') rows.push({ kind: 'taken', text: row.content, at })
  }
  return rows
}

// The kept messages no row shows delivered, in the order they came. Peers
// send identical texts on purpose (a resend, the same short approval), so a
// text is counted, never just matched. One delivery leaves a user row, a
// taken record, or an attachment with or without its taken record (as
// Claude Code 2.1.341 writes them), so the deliveries of one text are its
// user rows plus the larger of its taken records and attachments. Only rows
// written after the first kept copy count, and the queue delivers in order,
// so those deliveries are its earliest copies.
export function stillUnread(unread: readonly Unread[], rows: readonly Delivered[]): string[] {
  const copies = new Map<string, Unread[]>()
  for (const message of unread) copies.set(message.text, [...(copies.get(message.text) ?? []), message])
  const read = new Set<string>()
  for (const [text, kept] of copies) {
    const first = Math.min(...kept.map(message => message.at))
    const after = rows.filter(row => row.at >= first && row.text.includes(text))
    const count = (kind: Delivered['kind']) => after.filter(row => row.kind === kind).length
    const delivered = count('user') + Math.max(count('taken'), count('attachment'))
    for (const message of [...kept].sort((x, y) => x.at - y.at).slice(0, delivered)) read.add(message.id)
  }
  return unread.filter(message => !read.has(message.id)).map(message => message.text)
}

// The inbox less the messages one stored row delivered: as many copies of a
// text as the row holds, earliest first, so an identical message that came
// later stays unread.
export function withoutDelivered(inbox: readonly Unread[], row: string): Unread[] {
  const read = new Set<string>()
  for (const text of new Set(inbox.map(message => message.text))) {
    const held = row.split(text).length - 1
    const copies = inbox.filter(message => message.text === text).sort((x, y) => x.at - y.at)
    for (const message of copies.slice(0, held)) read.add(message.id)
  }
  return inbox.filter(message => !read.has(message.id))
}

// Takes every unread message off this conversation's inbox, for the follow-up
// of a move or a restart. A message whose row reached the transcript was read
// even where the append hook never heard of it: a plugin that runs first may
// answer session.append without passing it on.
export async function takeUnread($: EngineInterface, root: string, shared: string, sessionId: string): Promise<string[]> {
  const file = inboxFile(root, sessionId)
  const unread = await readJson<Unread[]>($, file, [])
  if (unread.length === 0) return []
  const removed = await run($, ['rm', '-f', file])
  if (removed.exitCode !== 0) throw new Error(`could not empty ${file}: ${removed.stderr.trim()}`)
  const tail = await runOnTranscript($, shared, sessionId, DELIVERY_ROWS)
  // With no transcript to check, every message is passed on: a repeat is better than a loss.
  return stillUnread(unread, tail.exitCode === 0 ? deliveredRows(tail.stdout) : [])
}

// Removes inboxes and address books untouched for INBOX_DAYS: their
// conversations ended for good.
export async function pruneInboxes($: EngineInterface, root: string): Promise<void> {
  const dir = dirOf(root)
  if (!(await $.fs.exists(dir))) return
  const now = await $.clock.now()
  for (const entry of await $.fs.list(dir)) {
    if (entry.kind !== 'file' || !(entry.name.endsWith('.inbox.json') || entry.name.endsWith('.book.json'))) continue
    const stat = await $.fs.stat(`${dir}/${entry.name}`).catch(() => undefined)
    if (stat !== undefined && now - stat.mtimeMs > INBOX_DAYS * 86_400_000) await run($, ['rm', '-f', `${dir}/${entry.name}`])
  }
}

// The inbox's writes, one at a time, so two deliveries never drop each
// other; `kept` numbers the messages this process kept.
export type Queue = { writing: Promise<void>; kept: number }

export function newQueue(): Queue {
  return { writing: Promise.resolve(), kept: 0 }
}

function inTurn(queue: Queue, work: () => Promise<void>): Promise<void> {
  queue.writing = queue.writing.then(work, work)
  return queue.writing
}

// Writes a delivery to this conversation's inbox, and its sender's address
// with the conversation that answers there now to the address book.
async function keep($: EngineInterface, queue: Queue, text: string): Promise<{ root: string; sessionId: string; id: string } | undefined> {
  const ctx = await context($)
  if (ctx === undefined) return undefined
  const sessionId = await $.session.id()
  const at = await $.clock.now()
  queue.kept += 1
  const id = `${at}-${queue.kept}`
  const from = fromAddress(text)
  const owner = from === undefined ? undefined : (await liveSessions($, ctx.shared)).bySocket.get(from)
  await inTurn(queue, async () => {
    await ensureDir($, ctx.root)
    const inbox = await readJson<Unread[]>($, inboxFile(ctx.root, sessionId), [])
    inbox.push({ id, at, text })
    await writePrivate($, inboxFile(ctx.root, sessionId), inbox)
    if (from === undefined || owner === undefined) return
    const book = await readJson<Book>($, bookFile(ctx.root, sessionId), {})
    if (book[from] === owner) return
    book[from] = owner
    await writePrivate($, bookFile(ctx.root, sessionId), book)
  })
  return { root: ctx.root, sessionId, id }
}

// A conversation that ends with no move or restart (those took what was
// unread for their follow-up): its inbox goes with it. Called at the
// session's end (register.ts); never rejects.
export async function endInbox($: EngineInterface, queue: Queue): Promise<void> {
  try {
    const ctx = await context($)
    if (ctx === undefined) return
    const file = inboxFile(ctx.root, await $.session.id())
    await inTurn(queue, async () => {
      const removed = await run($, ['rm', '-f', file])
      if (removed.exitCode !== 0) throw new Error(removed.stderr.trim())
    })
  } catch (error) {
    $.ui.log(`could not remove this conversation's message inbox (${describeError(error)}).`, { to: 'debug' })
  }
}

// Registers the inbox on `queue`, which register.ts also passes to endInbox.
export function registerInbox(on: On, queue: Queue): void {
  const serially = (work: () => Promise<void>) => inTurn(queue, work)

  // Kept before it is queued, so a process that ends at once still has it on
  // disk; taken back off if a hook consumed it.
  on('session.receive', async ($, e, next) => {
    const peer = e.origin.kind === 'peer' || e.origin.kind === 'peer-send-message'
    if (!peer || e.agentId !== undefined) return next(e)
    let held: { root: string; sessionId: string; id: string } | undefined
    try {
      held = await keep($, queue, e.text)
    } catch (error) {
      $.ui.log(`could not keep a message from another session for a restart (${describeError(error)}).`)
    }
    const result = await next(e)
    if (held !== undefined && 'consumed' in result && result.consumed !== undefined) {
      const { root, sessionId, id } = held
      await serially(() => dropKept($, root, sessionId, id)).catch((error: unknown) => {
        $.ui.log(`could not drop a consumed message from the inbox (${describeError(error)}).`, { to: 'debug' })
      })
    }
    return result
  })

  // A delivered message is read once the row carrying it is stored.
  on('session.append', async ($, e, next) => {
    const result = await next(e)
    // A delivery between turns is stored as a row of its own, one mid-turn
    // as an attachment (a queued command); the doors the engine uses for
    // either are taken, never a tool's or the model's own row.
    if (e.agentId !== undefined || !READ_DOORS.has(e.door)) return result
    const ctx = await context($)
    if (ctx === undefined) return result
    const sessionId = await $.session.id()
    const file = inboxFile(ctx.root, sessionId)
    if (!(await $.fs.exists(file))) return result
    const text = rowText(e.message.content)
    await serially(async () => {
      const inbox = await readJson<Unread[]>($, file, [])
      const left = withoutDelivered(inbox, text)
      if (left.length === inbox.length) return
      if (left.length === 0) {
        const removed = await run($, ['rm', '-f', file])
        if (removed.exitCode !== 0) throw new Error(`could not empty ${file}: ${removed.stderr.trim()}`)
      } else {
        await writePrivate($, file, left)
      }
    })
    return result
  }).catch(async ($, e, next) => {
    $.ui.log(`could not mark a message from another session read (${describeError(next.error)}).`, { to: 'debug' })
    return next(e)
  })

  on('session.send', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    // A name, not a socket: it may be a title a session holds (roles.ts).
    if (!e.to.startsWith('uds:')) {
      const titled = await titleRoute($, e.to)
      if ('next' in titled) return next(e)
      if ('refuse' in titled) return { isDelivered: false, reason: titled.refuse }
      $.ui.log(`a message to "${e.to}" went to the session that holds that title, ${titled.to}.`, { to: 'debug' })
      return next({ ...e, to: titled.to })
    }
    let way: ReturnType<typeof route> = { next: true }
    try {
      const ctx = await context($)
      if (ctx !== undefined) {
        const path = e.to.slice('uds:'.length)
        const book = await readJson<Book>($, bookFile(ctx.root, await $.session.id()), {})
        way = route(path, book[path], await liveSessions($, ctx.shared))
      }
    } catch (error) {
      $.ui.log(`could not check where a message should go (${describeError(error)}); sent as addressed.`, { to: 'debug' })
    }
    if ('next' in way) return next(e)
    if ('refuse' in way) return { isDelivered: false, reason: way.refuse }
    $.ui.log(`a message to a session that moved went to its new address, uds:${way.to}.`, { to: 'debug' })
    return next({ ...e, to: `uds:${way.to}` })
  })
}
