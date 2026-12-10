// Every background Bash call the session's permission check has allowed runs
// as a cca job (libexec/cca-job), so a restart after compaction or a move to
// another account leaves the work running (jobs.ts). The hook sits at
// `tool.run`, after the check: the check judges the model's own command, and
// the call made in its place carries that same command, byte for byte, in a
// quoted heredoc, in plain sight. Every other field of the call (description,
// timeout, dangerouslyDisableSandbox) is passed on as given, so a wrapped call
// never runs with less sandboxing than the call that was allowed. A wrap that
// fails runs the original call as it was. CCA_JOB_WRAP=off turns it off.
import type { On } from 'claude-code'
import { describeError } from './context'

// A word for bash that is `text` exactly.
function shellWord(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`
}

// A heredoc delimiter that does not occur in `command`. `random` returns a
// number in [0, 1), as Math.random does.
export function delimiter(command: string, random: () => number = Math.random): string {
  for (;;) {
    const word = `CCA_JOB_${Array.from({ length: 16 }, () => Math.floor(random() * 16).toString(16)).join('')}`
    if (!command.includes(word)) return word
  }
}

// The command that runs `command` as a cca job: `cca` is the cca binary's
// path. tests/job_property.py runs this form against bash directly.
export function wrapCommand(cca: string, command: string, word: string = delimiter(command)): string {
  return `${shellWord(cca)} job run <<'${word}'\n${command}\n${word}`
}

// Whether a call already runs through cca job, as `cca job run`, `cca job
// attach` or a wrapped call: never wrapped again.
export function isWrapped(cca: string, command: string): boolean {
  const start = command.trimStart()
  return start.startsWith('cca job ') || start.startsWith(`${shellWord(cca)} job `) || start.startsWith(`${cca} job `)
}

// The binary beside the plugin: <checkout>/plugin/hooks -> <checkout>/bin/cca.
export function ccaBinary(pluginRoot: string): string {
  return `${pluginRoot.replace(/\/+$/, '').replace(/\/plugin$/, '')}/bin/cca`
}

export function registerWrap(on: On): void {
  on('tool.run', async ($, e, next) => {
    if (e.tool !== 'Bash' || e.run_in_background !== true || e.command.trim() === '') return next(e)
    if ((await $.env.get('CCA_JOB_WRAP')) === 'off') return next(e)
    const cca = ccaBinary($.plugin.root)
    if (isWrapped(cca, e.command)) return next(e)
    const { tool_use_id: _id, agentId: _agent, requestMeta: _meta, ...call } = e as typeof e & { agentId?: string; requestMeta?: unknown }
    try {
      const answer = await $.tool.call({ ...call, command: wrapCommand(cca, e.command) })
      if (answer.deny === undefined && answer.isError !== true) return answer
      $.ui.log(`a background command ran without cca job: ${answer.deny ?? answer.text ?? 'the wrapped call failed'}`)
    } catch (error) {
      $.ui.log(`a background command ran without cca job (${describeError(error)})`)
    }
    return next(e)
  }).catch(async ($, e, next) => {
    // The hook failed: the call runs as it was, unless it already ran.
    $.ui.log(`a background command ran without cca job (${describeError(next.error)})`)
    return next(e)
  })
}
