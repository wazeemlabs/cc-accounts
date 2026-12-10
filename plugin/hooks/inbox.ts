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
import { context, describeError, run, runOnTranscript, writeAtomic } from './context'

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
  const made = await run($, ['mkdir', '-p', '-m', '700', dirOf(root)])
  if (made.exitCode !== 0) throw new Error(`could not make ${dirOf(root)}: ${made.stderr.trim()}`)
}

async function readJson<T>($: EngineInterface, path: string, empty: T): Promise<T> {
  if (!(await $.fs.exists(path))) return empty
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch (error) {
    $.ui.log(`could not read ${path} (${describeError(error)}); starting it afresh.`, { to: 'debug' })
    return empty
  }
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

// Writes a file only the user can read: the folder is 700 and the file 600.
async function writePrivate($: EngineInterface, path: string, value: unknown): Promise<void> {
  await writeAtomic($, path, `${JSON.stringify(value)}\n`)
  const made = await run($, ['chmod', '600', path])
  if (made.exitCode !== 0) throw new Error(`could not make ${path} private: ${made.stderr.trim()}`)
}

const inboxFile = (root: string, sessionId: string) => `${dirOf(root)}/${sessionId}.inbox.json`
const bookFile = (root: string, sessionId: string) => `${dirOf(root)}/${sessionId}.book.json`

// Takes every unread message off this conversation's inbox, for the follow-up
// of a move or a restart.
// How much of the transcript's end is read for the rows that carried messages.
export const READ_TAIL_BYTES = 8 * 1024 * 1024

// The text of every row of the transcript's end that carried a delivery to the
// conversation: a user row, an attachment (a message delivered mid-turn) and
// the queue record of a message taken off the queue. A message waiting in the
// queue is in an `enqueue` record only, so it does not count as read.
export function deliveredText(tail: string): string {
  const texts: string[] = []
  for (const line of tail.split('\n')) {
    if (line === '') continue
    let row: { type?: unknown; operation?: unknown; content?: unknown; message?: { content?: unknown }; attachment?: { prompt?: unknown } }
    try {
      row = JSON.parse(line)
    } catch {
      // The first line of a tail cut mid-row.
      continue
    }
    if (row.type === 'user') texts.push(rowText(row.message?.content))
    else if (row.type === 'attachment' && typeof row.attachment?.prompt === 'string') texts.push(row.attachment.prompt)
    else if (row.type === 'queue-operation' && row.operation !== 'enqueue' && typeof row.content === 'string') texts.push(row.content)
  }
  return texts.join('\n')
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
  const tail = await runOnTranscript($, shared, sessionId, `tail -c ${READ_TAIL_BYTES} "$f"`)
  // With no transcript to check, every message is passed on: a repeat is better than a loss.
  const delivered = tail.exitCode === 0 ? deliveredText(tail.stdout) : ''
  return unread.map(message => message.text).filter(text => !delivered.includes(text))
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
type Queue = { writing: Promise<void>; kept: number }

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

export function registerInbox(on: On): void {
  // One write at a time per file, so two deliveries never drop each other.
  const queue: Queue = { writing: Promise.resolve(), kept: 0 }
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

  // A conversation that ends with no move or restart (those took what was
  // unread for their follow-up): its inbox goes with it.
  on('session.end', async ($, e, next) => {
    const result = await next(e)
    try {
      const ctx = await context($)
      if (ctx !== undefined) {
        const file = inboxFile(ctx.root, await $.session.id())
        await serially(async () => {
          const removed = await run($, ['rm', '-f', file])
          if (removed.exitCode !== 0) throw new Error(removed.stderr.trim())
        })
      }
    } catch (error) {
      $.ui.log(`could not remove this conversation's message inbox (${describeError(error)}).`, { to: 'debug' })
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
      const left = inbox.filter(message => !text.includes(message.text))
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
    if (e.agentId !== undefined || !e.to.startsWith('uds:')) return next(e)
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
