// A background copy Claude Code left running as the last process ended (forks.ts).
import { describe, expect, test } from 'claude-code/testing'
import { FORK_MS, forkOf } from '../hooks/forks'
import { HOME, START, TERMINAL, world } from './world'

const COPY = 'a27b1e74-2213-457a-a012-542e0ee4b48b'
const row = (at: number) => JSON.stringify({ type: 'continued-in', timestamp: new Date(at).toISOString(), sessionId: 'x', continuedInSessionId: COPY })
function copyRunning(w: ReturnType<typeof world>): void {
  w.files.set(`${HOME}/.claude-shared/sessions/68973.json`, JSON.stringify({ pid: 68973, sessionId: COPY, messagingSocketPath: '/tmp/cc-socks/68973.sock' }))
  w.files.set('/tmp/cc-socks/68973.sock', '')
}
const warned = (w: ReturnType<typeof world>) => w.logs.filter(line => line.includes('handed it to background session')).length

describe('a reopened conversation', () => {
  test('says so when the last exit left a background copy running', async ($, on) => {
    const w = world(on, TERMINAL)
    w.transcript.tail = `${row(w.clock.now())}\n`
    copyRunning(w)
    await $.session.start(START)
    expect(warned(w)).toBe(1)
    expect(w.logs.join('\n')).toContain(`${COPY} (uds:/tmp/cc-socks/68973.sock)`)
    expect(w.killed).toEqual([])
  })

  test('says nothing of a copy that has ended', async ($, on) => {
    const w = world(on, TERMINAL)
    w.transcript.tail = `${row(w.clock.now())}\n`
    await $.session.start(START)
    expect(warned(w)).toBe(0)
  })

  test('says nothing of a hand-off from an earlier exit', async ($, on) => {
    const w = world(on, TERMINAL)
    w.transcript.tail = `${row(w.clock.now() - FORK_MS - 1)}\n`
    copyRunning(w)
    await $.session.start(START)
    expect(warned(w)).toBe(0)
  })

  test('says nothing when the transcript has no hand-off', async ($, on) => {
    const w = world(on, TERMINAL)
    w.transcript.tail = ''
    copyRunning(w)
    await $.session.start(START)
    expect(warned(w)).toBe(0)
  })
})

test('a continued-in row, and nothing else, is a hand-off', () => {
  expect(forkOf(row(1_000))).toEqual({ sessionId: COPY, at: 1_000 })
  expect(forkOf('')).toBeUndefined()
  expect(forkOf('{"type":"user"}')).toBeUndefined()
  expect(forkOf('{"type":"continued-in","timestamp":"bad","continuedInSessionId":"y"}')).toBeUndefined()
})
