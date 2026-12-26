// Messages from other sessions survive a move or a restart (inbox.ts).
import { describe, expect, test } from 'claude-code/testing'
import { followUpText } from '../hooks/usage'
import { deliveredRows, fromAddress, route, rowText, stillUnread, withoutDelivered } from '../hooks/inbox'
import { HOME, ROOT, SESSION, START, SWITCH, TERMINAL, world } from './world'

const SHARED = `${HOME}/.claude-shared`
const INBOX = `${ROOT}/messages/${SESSION}.inbox.json`
const BOOK = `${ROOT}/messages/${SESSION}.book.json`
const PEER_SOCKET = '/tmp/cc-socks/700.sock'
const PEER = 'aaaaaaaa-1111-4222-8333-944455556666'
const OTHER = 'bbbbbbbb-1111-4222-8333-944455556666'
const envelope = (from: string, text: string) =>
  `<cross-session-message from="uds:${from}" from-name="Planner" from-mode="prompting">\n${text}\n</cross-session-message>`
// A running session as Claude Code lists it, and its socket.
function running(w: ReturnType<typeof world>, pid: string, sessionId: string): void {
  w.files.set(`${SHARED}/sessions/${pid}.json`, JSON.stringify({ pid: Number(pid), sessionId, messagingSocketPath: `/tmp/cc-socks/${pid}.sock` }))
  w.files.set(`/tmp/cc-socks/${pid}.sock`, '')
}
function ended(w: ReturnType<typeof world>, pid: string): void {
  w.files.delete(`${SHARED}/sessions/${pid}.json`)
  w.files.delete(`/tmp/cc-socks/${pid}.sock`)
}
const MODEL = { kind: 'model' as const }
const peerOrigin = { kind: 'peer' as const }
const unreadIn = (w: ReturnType<typeof world>) => (JSON.parse(w.files.get(INBOX) ?? '[]') as { text: string }[]).map(m => m.text)

describe('a message delivered and not yet read', () => {
  test('is kept as it arrives, and taken off once the row carrying it is stored', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, '700', PEER)
    const text = envelope(PEER_SOCKET, 'please review')
    await $.session.receive({ origin: peerOrigin, text })
    expect(unreadIn(w)).toEqual([text])
    expect(w.modes).toContain(`mkdir -p -m 700 ${ROOT}/messages`)
    expect(w.modes).toContain(`chmod 600 ${INBOX}`)
    expect(w.logs.join('\n')).not.toContain('please review')
    await $.session.append({ message: { role: 'user', content: [{ type: 'text', text }] } as never, door: 'delivery', origin: { kind: 'engine' } as never, uuid: 'u1' } as never)
    expect(w.files.has(INBOX)).toBe(false)
  })

  test("reaches the reopened conversation in a restart's follow-up, once, in order, and leaves the inbox empty", async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const first = envelope(PEER_SOCKET, 'first')
    const second = envelope(PEER_SOCKET, 'second')
    await $.session.receive({ origin: peerOrigin, text: first })
    await $.session.receive({ origin: peerOrigin, text: second })
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [] }] })
    await w.clock.advance(0)
    const request = w.files.get(SWITCH) ?? ''
    expect(request).toContain('These messages from other sessions reached this session before it restarted and were not read yet:')
    expect(request.indexOf('first')).toBeLessThan(request.indexOf('second'))
    expect(request.split('first').length - 1).toBe(1)
    expect(w.files.has(INBOX)).toBe(false)
  })

  test('a message the transcript shows was delivered is not carried, though the append hook never heard of it', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const read = envelope(PEER_SOCKET, 'already read')
    const queued = envelope(PEER_SOCKET, 'still queued')
    await $.session.receive({ origin: peerOrigin, text: read })
    await $.session.receive({ origin: peerOrigin, text: queued })
    const now = new Date(w.clock.now()).toISOString()
    w.transcript.tail = [
      JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: queued, timestamp: now }),
      JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: read }, timestamp: now }),
    ].join('\n') + '\n'
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [] }] })
    await w.clock.advance(0)
    const request = w.files.get(SWITCH) ?? ''
    expect(request).toContain('still queued')
    expect(request).not.toContain('already read')
  })

  test('a message read before megabytes of tool results is not carried either', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const read = envelope(PEER_SOCKET, 'already read')
    const late = envelope(PEER_SOCKET, 'read last')
    await $.session.receive({ origin: peerOrigin, text: read })
    await $.session.receive({ origin: peerOrigin, text: late })
    const timestamp = new Date(w.clock.now()).toISOString()
    const result = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(1024 * 1024) }] }, timestamp })
    w.transcript.tail = [
      JSON.stringify({ type: 'user', message: { content: read }, timestamp }),
      ...Array.from({ length: 6 }, () => result),
      JSON.stringify({ type: 'user', message: { content: late }, timestamp }),
    ].join('\n') + '\n'
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [] }] })
    await w.clock.advance(0)
    expect(w.files.has(SWITCH)).toBe(true)
    expect(w.files.get(SWITCH)).not.toContain('read last')
    expect(w.files.get(SWITCH)).not.toContain('already read')
  })

  test('two identical texts from one peer, both unread, both reach the follow-up, though the same text was read before', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    const text = envelope(PEER_SOCKET, 'Approved: push')
    const before = new Date(w.clock.now() - 60_000).toISOString()
    await $.session.receive({ origin: peerOrigin, text })
    await w.clock.advance(1000)
    await $.session.receive({ origin: peerOrigin, text })
    w.transcript.tail = JSON.stringify({ type: 'user', message: { content: text }, timestamp: before }) + '\n'
    await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'go', toolUses: [] }] })
    await w.clock.advance(0)
    expect((w.files.get(SWITCH) ?? '').split('Approved: push').length - 1).toBe(2)
  })

  test('a message a hook consumed, or one from a subagent, is not kept', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await $.session.receive({ origin: peerOrigin, text: envelope(PEER_SOCKET, 'x'), agentId: 'a1' })
    await $.session.receive({ origin: { kind: 'task-notification' }, text: 'done' })
    expect(unreadIn(w)).toEqual([])
  })

  test('goes with the conversation when it ends with no move', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await $.session.receive({ origin: peerOrigin, text: envelope(PEER_SOCKET, 'x') })
    await $.session.end({ reason: 'prompt_input_exit' } as never)
    expect(w.files.has(INBOX)).toBe(false)
  })
})

describe('a message sent to the address a session had before it moved', () => {
  test('goes to where that conversation runs now', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, '700', PEER)
    await $.session.receive({ origin: peerOrigin, text: envelope(PEER_SOCKET, 'review please') })
    expect(JSON.parse(w.files.get(BOOK) ?? '{}')).toEqual({ [PEER_SOCKET]: PEER })
    ended(w, '700')
    running(w, '701', PEER)
    const sent = await $.session.send({ to: `uds:${PEER_SOCKET}`, text: 'done', origin: MODEL })
    expect(sent.isDelivered).toBe(true)
    expect(w.sent.at(-1)).toEqual({ to: 'uds:/tmp/cc-socks/701.sock', text: 'done' })
  })

  test('goes there after two moves in a row', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, '700', PEER)
    await $.session.receive({ origin: peerOrigin, text: envelope(PEER_SOCKET, 'hi') })
    ended(w, '700')
    running(w, '701', PEER)
    ended(w, '701')
    running(w, '702', PEER)
    await $.session.send({ to: `uds:${PEER_SOCKET}`, text: 'done', origin: MODEL })
    expect(w.sent.at(-1)?.to).toBe('uds:/tmp/cc-socks/702.sock')
  })

  test('never reaches another session that took over the address, its pid reused: it goes to the one it was meant for', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, '700', PEER)
    await $.session.receive({ origin: peerOrigin, text: envelope(PEER_SOCKET, 'hi') })
    ended(w, '700')
    running(w, '700', OTHER)
    running(w, '705', PEER)
    await $.session.send({ to: `uds:${PEER_SOCKET}`, text: 'done', origin: MODEL })
    expect(w.sent.at(-1)?.to).toBe('uds:/tmp/cc-socks/705.sock')
  })

  test('is refused, and says to look the session up by name, when that conversation runs nowhere, even with the address taken over', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    running(w, '700', PEER)
    await $.session.receive({ origin: peerOrigin, text: envelope(PEER_SOCKET, 'hi') })
    ended(w, '700')
    running(w, '700', OTHER)
    const before = w.sent.length
    const sent = await $.session.send({ to: `uds:${PEER_SOCKET}`, text: 'done', origin: MODEL })
    expect(sent.isDelivered).toBe(false)
    expect(sent.reason).toContain('ListAgents')
    expect(w.sent.length).toBe(before)
  })

  test('an address the session never met, or a name, is sent as addressed', async ($, on) => {
    const w = world(on, TERMINAL)
    await $.session.start(START)
    await $.session.send({ to: 'uds:/tmp/cc-socks/999.sock', text: 'a', origin: MODEL })
    await $.session.send({ to: 'Planner', text: 'b', origin: MODEL })
    expect(w.sent.slice(-2).map(s => s.to)).toEqual(['uds:/tmp/cc-socks/999.sock', 'Planner'])
  })
})

test('route: as addressed while the conversation met there still answers there', () => {
  const live = { bySocket: new Map([['/s/1', 'A']]), bySession: new Map([['A', '/s/1']]) }
  expect(route('/s/1', 'A', live)).toEqual({ next: true })
  expect(route('/s/1', undefined, live)).toEqual({ next: true })
  expect(route('/s/9', 'A', live)).toEqual({ to: '/s/1' })
  expect('refuse' in route('/s/1', 'B', live)).toBe(true)
})

test("the envelope's from address, and a row's text", () => {
  expect(fromAddress(envelope('/tmp/cc-socks/1.sock', 'x'))).toBe('/tmp/cc-socks/1.sock')
  expect(fromAddress('no envelope')).toBeUndefined()
  expect(rowText([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }])).toBe('a\n\nb')
  expect(rowText('plain')).toBe('plain')
})

test('a follow-up with unread messages alone still asks the reopened conversation to read them', () => {
  const text = followUpText({ from: '1', to: '2', stop: undefined, interrupted: false, stopped: [], unread: ['m1'] })
  expect(text).toBe('[cc-accounts] This message from other sessions reached this session before it moved to the 2 account and was not read yet:\n\nm1')
})

test("the transcript's delivery rows: user rows, attachments and taken records with their time, never a queued one or an undated one", () => {
  const t = '2026-12-10T18:00:00.000Z'
  const tail = [
    `{"type":"user","message":{"content":"typed"},"timestamp":"${t}"}`,
    `{"type":"attachment","attachment":{"prompt":"mid-turn"},"timestamp":"${t}"}`,
    `{"type":"queue-operation","operation":"remove","content":"taken","timestamp":"${t}"}`,
    `{"type":"queue-operation","operation":"enqueue","content":"waiting","timestamp":"${t}"}`,
    '{"type":"user","message":{"content":"undated"}}',
    'half a row',
  ].join('\n')
  const at = Date.parse(t)
  expect(deliveredRows(tail)).toEqual([
    { kind: 'user', text: 'typed', at },
    { kind: 'attachment', text: 'mid-turn', at },
    { kind: 'taken', text: 'taken', at },
  ])
})

describe('identical messages are counted, never merged', () => {
  const m = (id: string, at: number, text = 'Approved: push') => ({ id, at, text })
  test('two identical texts from one peer, both unread, are both carried', () => {
    expect(stillUnread([m('a', 10), m('b', 20)], [])).toEqual(['Approved: push', 'Approved: push'])
  })
  test('an earlier identical message, read before these came, reads none of them', () => {
    const rows = [{ kind: 'user' as const, text: 'Approved: push', at: 5 }]
    expect(stillUnread([m('a', 10), m('b', 20)], rows)).toEqual(['Approved: push', 'Approved: push'])
  })
  test("one delivery's attachment and taken record read one copy, the earliest", () => {
    const rows = [{ kind: 'attachment' as const, text: 'x Approved: push y', at: 30 }, { kind: 'taken' as const, text: 'Approved: push', at: 31 }]
    expect(stillUnread([m('b', 20), m('a', 10), m('c', 25, 'other')], rows)).toEqual(['Approved: push', 'other'])
  })
  test('a user row and a taken record are two deliveries', () => {
    const rows = [{ kind: 'user' as const, text: 'Approved: push', at: 30 }, { kind: 'taken' as const, text: 'Approved: push', at: 31 }]
    expect(stillUnread([m('a', 10), m('b', 20)], rows)).toEqual([])
  })
  test('a stored row marks as many copies read as it holds, earliest first', () => {
    const inbox = [m('b', 20), m('a', 10), m('c', 30, 'other')]
    expect(withoutDelivered(inbox, 'Approved: push').map(x => x.id)).toEqual(['b', 'c'])
    expect(withoutDelivered(inbox, 'Approved: push\n\nApproved: push').map(x => x.id)).toEqual(['c'])
  })
})
