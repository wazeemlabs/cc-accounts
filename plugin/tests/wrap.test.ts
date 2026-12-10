// Every allowed background Bash call runs as a cca job (wrap.ts), carrying
// the model's own command byte for byte and every other field as given.
import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { ccaBinary, delimiter, wrapCommand } from '../hooks/wrap'

const CCA = '/Users/me/.local/share/cc-accounts/bin/cca'
const started = { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1', backgroundOutputPath: '/t/b1.output' }

type Seen = Record<string, unknown>
// The cca binary a wrapped command runs: its first word, unquoted.
const binaryIn = (wrapped: string) => wrapped.slice(1, wrapped.indexOf("' job run "))
// The engine beneath the plugin: each run is recorded, and the wrapped one,
// or every one with `refuse`, answers as `answer` says.
function engine(on: On, answer: (seen: Seen) => unknown = () => ({ result: started, text: 'started' })) {
  const runs: Seen[] = []
  mock.env(on, { HOME: '/Users/me' })
  const logs: string[] = []
  on('ui.log', async (_$, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('tool.run', async (_$, e) => {
    runs.push({ ...(e as unknown as Seen) })
    return answer(e as unknown as Seen) as never
  })
  return Object.assign(runs, { logs })
}

describe('a background Bash call runs as a cca job', () => {
  test('an allowed background call runs as the same command in a cca job, with every other field as given, the sandbox setting included', async ($, on) => {
    const runs = engine(on)
    const command = `cd /tmp && echo "it's $HOME" \`x\`\ncat <<'EOF'\nraw\nEOF\n`
    const answer = await $.tool.call({ tool: 'Bash', command, description: 'build', timeout: 5000, run_in_background: true, dangerouslyDisableSandbox: true })
    expect(answer.result).toEqual(started)
    const wrapped = runs.find(run => String(run.command).includes(" job run <<'CCA_JOB_"))
    expect(wrapped).toBeDefined()
    expect(wrapped).toMatchObject({ tool: 'Bash', description: 'build', timeout: 5000, run_in_background: true, dangerouslyDisableSandbox: true })
    const text = String(wrapped?.command)
    const word = /<<'(CCA_JOB_[0-9a-f]{16})'\n/.exec(text)?.[1] ?? ''
    expect(text).toBe(wrapCommand(binaryIn(text), command, word))
    expect(binaryIn(text)).toMatch(/\/bin\/cca$/)
    // The original call itself never ran.
    expect(runs.filter(run => run.command === command)).toEqual([])
  })

  test('a call allowed with the sandbox on keeps it on: no sandbox field is added', async ($, on) => {
    const runs = engine(on)
    await $.tool.call({ tool: 'Bash', command: 'make ci', run_in_background: true })
    expect(runs).toHaveLength(1)
    expect('dangerouslyDisableSandbox' in (runs[0] ?? {})).toBe(false)
  })

  test('a foreground call, an empty one, and one already through cca job run as they are', async ($, on) => {
    const runs = engine(on, seen => ({ result: { ...started, backgroundTaskId: undefined, stdout: String(seen.command) }, text: '' }))
    // The binary the hook wraps with, read from a call it wraps.
    await $.tool.call({ tool: 'Bash', command: 'true', run_in_background: true })
    const cca = binaryIn(String(runs.pop()?.command))
    const already = wrapCommand(cca, 'make')
    for (const call of [
      { tool: 'Bash' as const, command: 'ls' },
      { tool: 'Bash' as const, command: '   ', run_in_background: true },
      { tool: 'Bash' as const, command: "cca job run 'make ci'", run_in_background: true },
      { tool: 'Bash' as const, command: 'cca job attach 1-a', run_in_background: true },
      { tool: 'Bash' as const, command: already, run_in_background: true },
    ]) await $.tool.call(call)
    expect(runs.map(run => run.command)).toEqual(['ls', '   ', "cca job run 'make ci'", 'cca job attach 1-a', already])
  })

  test('a wrapped call that is refused or fails runs the original call as it was, and says why', async ($, on) => {
    const runs = engine(on, seen => (String(seen.command).includes(' job run <<') ? { deny: 'no jobs here' } : { result: started, text: 'started' }))
    const answer = await $.tool.call({ tool: 'Bash', command: 'npm test', run_in_background: true })
    expect(answer.result).toEqual(started)
    expect(runs.map(run => run.command).at(-1)).toBe('npm test')
    expect(runs.logs).toContain('a background command ran without cca job: no jobs here')
  })
})

test('the heredoc delimiter never occurs in the command', () => {
  const draws = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5]
  let at = 0
  const random = () => draws[Math.min(at++, draws.length - 1)] ?? 0
  const command = 'echo CCA_JOB_0000000000000000'
  const word = delimiter(command, random)
  expect(word).not.toBe('CCA_JOB_0000000000000000')
  expect(command.includes(word)).toBe(false)
})

test('the cca binary is the one beside the plugin', () => {
  expect(ccaBinary('/Users/me/.local/share/cc-accounts/plugin')).toBe(CCA)
  expect(ccaBinary('/Users/me/.local/share/cc-accounts/plugin/')).toBe(CCA)
})
