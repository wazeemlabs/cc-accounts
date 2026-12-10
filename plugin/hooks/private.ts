// Files only the user can read: a folder made with mode 700 and JSON files
// set to 600 after their atomic write (inbox.ts, crons.ts).
import type { EngineInterface } from 'claude-code'
import { describeError, run, writeAtomic } from './context'

export async function ensurePrivateDir($: EngineInterface, dir: string): Promise<void> {
  const made = await run($, ['mkdir', '-p', '-m', '700', dir])
  if (made.exitCode !== 0) throw new Error(`could not make ${dir}: ${made.stderr.trim()}`)
}

// A JSON file, or `empty` when it is missing or unreadable (said in the debug log).
export async function readJson<T>($: EngineInterface, path: string, empty: T): Promise<T> {
  if (!(await $.fs.exists(path))) return empty
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch (error) {
    $.ui.log(`could not read ${path} (${describeError(error)}); starting it afresh.`, { to: 'debug' })
    return empty
  }
}

export async function writePrivate($: EngineInterface, path: string, value: unknown): Promise<void> {
  await writeAtomic($, path, `${JSON.stringify(value)}\n`)
  const made = await run($, ['chmod', '600', path])
  if (made.exitCode !== 0) throw new Error(`could not make ${path} private: ${made.stderr.trim()}`)
}

export async function removeFile($: EngineInterface, path: string): Promise<void> {
  const removed = await run($, ['rm', '-f', path])
  if (removed.exitCode !== 0) throw new Error(`could not remove ${path}: ${removed.stderr.trim()}`)
}
