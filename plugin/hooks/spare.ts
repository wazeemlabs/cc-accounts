// Accounts the person wants used less, as they set them with /account spare.
// spare.json maps an account's name to its settings: `{}` for an account kept
// spare, `{"cap": 50}` for one that also stops taking sessions once its week
// reaches 50%. A spare account is the last resort (usage.ts): no session
// starts or moves there while another account has room, and a session on it
// leaves at a turn's end for an account with room. Its cap lowers its weekly
// leave and take lines, so past it sessions leave and none arrive; with every
// other account full too, a session already there stays.
import type { EngineInterface } from 'claude-code'
import { describeError, writeAtomic } from './context'

export type Spare = { cap?: number }

export type Spares = ReadonlyMap<string, Spare>

export function spareFile(root: string): string {
  return `${root}/spare.json`
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Whether `cap` is a weekly percentage a cap may be: above 0 and below 100.
function validCap(cap: number): boolean {
  return cap > 0 && cap < 100
}

// A cap as the person typed it (`50`, `40%`, `12.5`), or undefined when it is
// not a percentage above 0 and below 100.
export function parseCap(text: string): number | undefined {
  const match = /^([0-9]+(\.[0-9]+)?)%?$/.exec(text)
  if (match === null) return undefined
  const cap = Number(match[1])
  return validCap(cap) ? cap : undefined
}

// The file's settings, or undefined when it is not a spare file.
export function parseSpares(text: string): Map<string, Spare> | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    // Not JSON: the caller reports it and keeps no account spare.
    return undefined
  }
  if (!isObject(value)) return undefined
  const spares = new Map<string, Spare>()
  for (const [name, entry] of Object.entries(value)) {
    if (name === '' || !isObject(entry)) return undefined
    const { cap } = entry
    if (cap === undefined) spares.set(name, {})
    else if (typeof cap === 'number' && validCap(cap)) spares.set(name, { cap })
    else return undefined
  }
  return spares
}

export function formatSpares(spares: Spares): string {
  const sorted = [...spares.entries()].sort(([a], [b]) => a.localeCompare(b))
  return `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`
}

export async function readSpares($: EngineInterface, root: string): Promise<Map<string, Spare>> {
  const file = spareFile(root)
  if (!(await $.fs.exists(file))) return new Map()
  let text: string
  try {
    text = await $.fs.read(file)
  } catch (error) {
    $.ui.log(`cc-accounts: could not read ${file} (${describeError(error)}); no account is kept spare.`)
    return new Map()
  }
  const spares = parseSpares(text)
  if (spares === undefined) {
    $.ui.log(`cc-accounts: ${file} is not a spare file; no account is kept spare.`)
    return new Map()
  }
  return spares
}

// Keeps `name` spare with `spare`'s settings, or uses it as usual again when
// `spare` is undefined.
export async function setSpare($: EngineInterface, root: string, name: string, spare: Spare | undefined): Promise<void> {
  const spares = await readSpares($, root)
  if (spare === undefined) spares.delete(name)
  else spares.set(name, spare)
  await writeAtomic($, spareFile(root), formatSpares(spares))
}

// `spare` or `spare, cap 50%`, for the lists that name an account.
export function describeSpare(spare: Spare | undefined): string {
  if (spare === undefined) return ''
  return spare.cap === undefined ? 'spare' : `spare, cap ${spare.cap}%`
}
