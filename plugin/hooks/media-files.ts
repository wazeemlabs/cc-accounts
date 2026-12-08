// What the media rows share: which files a tool call holds and of what kind,
// the temporary folder their copies go to, a once-per-file memo, and the box of
// cells a picture keeps its shape in.
import type { EngineInterface } from 'claude-code'

export type Kind = 'image' | 'video' | 'audio'
export type Call = { tool: string; input: unknown; isRunning: boolean; isErrored: boolean }

const KINDS: ReadonlyArray<[Kind, RegExp]> = [
  ['image', /\.(png|jpe?g|gif|webp|heic|tiff?|bmp)$/i],
  ['video', /\.(mp4|mov|m4v|webm|mkv|avi)$/i],
  ['audio', /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?|caf)$/i],
]
export const MAX_COLUMNS = 80
export const MAX_ROWS = 28
// A terminal cell is about twice as tall as it is wide.
const CELL_ASPECT = 2.1

export function kindOf(path: string): Kind | undefined {
  return KINDS.find(([, pattern]) => pattern.test(path))?.[0]
}

// The media files of a finished call, as the model wrote them: every file a
// SendUserFile sends, and the picture a Read reads.
export function mediaPaths(call: Call): string[] {
  if (call.isRunning || call.isErrored) return []
  const args = (call.input ?? {}) as { files?: unknown; file_path?: unknown }
  if (call.tool === 'SendUserFile' && Array.isArray(args.files)) {
    return args.files.filter((f): f is string => typeof f === 'string' && kindOf(f) !== undefined)
  }
  if (call.tool === 'Read' && typeof args.file_path === 'string' && kindOf(args.file_path) === 'image') {
    return [args.file_path]
  }
  return []
}

// The largest box within MAX_COLUMNS by MAX_ROWS that keeps the picture's
// shape: the terminal stretches a picture to fill its box.
export function boxFor(width: number, height: number): { columns: number; rows: number } {
  let columns = MAX_COLUMNS
  let rows = Math.round((columns * height) / width / CELL_ASPECT)
  if (rows > MAX_ROWS) {
    rows = MAX_ROWS
    columns = Math.round((rows * CELL_ASPECT * width) / height)
  }
  return { columns: Math.max(1, Math.min(MAX_COLUMNS, columns)), rows: Math.max(1, rows) }
}

let cacheDir: Promise<string> | undefined

// The per-user temporary folder macOS gives every process, so no other user
// reads or plants the copies; macOS deletes a file there unused for three days.
export function cache($: EngineInterface): Promise<string> {
  cacheDir ??= (async () => {
    const found = await $.process.run(['getconf', 'DARWIN_USER_TEMP_DIR'])
    const base = found.stdout.trim()
    if (found.exitCode !== 0 || base === '') throw new Error('getconf gave no user temporary folder')
    const dir = `${base.replace(/\/$/, '')}/cc-accounts-images`
    const made = await $.process.run(['mkdir', '-p', dir])
    if (made.exitCode !== 0) throw new Error(`could not make ${dir}: ${made.stderr.trim()}`)
    return dir
  })()
  return cacheDir
}

// A copy's name in the cache: the source's path and modification time.
export function cacheName(dir: string, path: string, mtime: number, suffix: string): string {
  return `${dir}/${path.replace(/[^A-Za-z0-9._-]/g, '_').slice(-180)}-${mtime}${suffix}`
}

// The transcript redraws often: `make` runs once per file and modification
// time, a failure too, so a bad file is not retried at every redraw; a
// changed file is. A file rewritten many times adds a key each time, so
// past MEMO_KEYS the memo starts over rather than grow for the session.
const MEMO_KEYS = 256

export async function once<T>(
  $: EngineInterface,
  memo: Map<string, Promise<T>>,
  path: string,
  make: (mtime: number) => Promise<T>,
): Promise<T | undefined> {
  const stat = await $.fs.stat(path)
  if (stat.kind !== 'file') return undefined
  const mtime = Math.round(stat.mtimeMs)
  const key = `${path}\0${mtime}`
  let job = memo.get(key)
  if (job === undefined) {
    if (memo.size >= MEMO_KEYS) memo.clear()
    job = make(mtime)
    memo.set(key, job)
  }
  return job
}

// 83 seconds as "1:23".
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
