// What the media rows share: which files a tool call holds and of what kind,
// the temporary folder their copies go to, a once-per-file memo, and the box of
// cells a picture keeps its shape in.
import type { EngineInterface } from 'claude-code'

export type Kind = 'image' | 'video' | 'audio'
export type Call = { tool: string; input: unknown; output?: unknown; isRunning: boolean; isErrored: boolean }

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

// The media files of a finished call: every file a SendUserFile sent, by
// the absolute path its result resolved (the model may have written one
// relative to a folder the session has since left), else as written; and
// the picture a Read read.
export function mediaPaths(call: Call): string[] {
  if (call.isRunning || call.isErrored) return []
  const args = (call.input ?? {}) as { files?: unknown; file_path?: unknown }
  if (call.tool === 'SendUserFile') {
    const sent = (call.output as { attachments?: unknown } | undefined)?.attachments
    const files = Array.isArray(sent)
      ? sent.map(a => (a as { path?: unknown } | null)?.path)
      : Array.isArray(args.files) ? args.files : []
    return files.filter((f): f is string => typeof f === 'string' && kindOf(f) !== undefined)
  }
  if (call.tool === 'Read' && typeof args.file_path === 'string' && kindOf(args.file_path) === 'image') {
    return [args.file_path]
  }
  return []
}

// The largest box within MAX_COLUMNS (or a narrower `maxColumns`) by
// MAX_ROWS that keeps the picture's shape: the terminal stretches a picture
// to fill its box.
export function boxFor(width: number, height: number, maxColumns = MAX_COLUMNS): { columns: number; rows: number } {
  const most = Math.max(1, Math.min(MAX_COLUMNS, maxColumns))
  let columns = most
  let rows = Math.round((columns * height) / width / CELL_ASPECT)
  if (rows > MAX_ROWS) {
    rows = MAX_ROWS
    columns = Math.round((rows * CELL_ASPECT * width) / height)
  }
  return { columns: Math.max(1, Math.min(most, columns)), rows: Math.max(1, rows) }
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

// A copy's name in the cache: a hash of the source's whole path, so no two
// sources share one, its file name to read by, and its modification time.
export function cacheName(dir: string, path: string, mtime: number, suffix: string): string {
  const name = (path.split('/').pop() ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(-80)
  return `${dir}/${pathHash(path)}-${name}-${mtime}${suffix}`
}

// FNV-1a over the path's UTF-16 units, 32 bits as 8 hex digits: a name, not
// a secret, and two paths in one cache folder colliding is one in 4 billion.
export function pathHash(path: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < path.length; i++) {
    hash ^= path.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

// Whether `stat` failed because nothing is there: the engine's message ends
// in the errno word (its own example reads it so).
export function isMissing(error: unknown): boolean {
  return error instanceof Error && / failed: ENOENT$/.test(error.message)
}

// The transcript redraws often: `make` runs once per file and modification
// time, a failure too, so a bad file is not retried at every redraw; a
// changed file is. A file rewritten many times adds a key each time, so
// past MEMO_KEYS the memo starts over rather than grow for the session.
//
// `make` runs on a timer, never in the draw that first asked: the engine
// abandons a `ui.render` dispatch when a newer draw of its row replaces it,
// and the `$` calls in flight end with it. A job made inside a draw failed
// with "$.process.run(getconf) aborted" (2026-12-12), and the memo then kept
// that failure for the file and the session. A timer is a dispatch of its
// own, so the job runs to its end and every draw waits on the same one. A
// draw abandoned while it waited has drawn the row alone, so a settled job
// draws the rows again, as playing does.
const MEMO_KEYS = 256

export async function once<T>(
  $: EngineInterface,
  memo: Map<string, Promise<T>>,
  path: string,
  make: (mtime: number) => Promise<T>,
): Promise<T | undefined> {
  // A file sent and since removed draws nothing more than its tool row.
  const stat = await $.fs.stat(path).catch(error => {
    if (isMissing(error)) return undefined
    throw error
  })
  if (stat?.kind !== 'file') return undefined
  const mtime = Math.round(stat.mtimeMs)
  const key = `${path}\0${mtime}`
  let job = memo.get(key)
  if (job === undefined) {
    if (memo.size >= MEMO_KEYS) memo.clear()
    job = new Promise<T>((resolve, reject) => {
      $.clock.after(0, () => {
        make(mtime)
          .then(resolve, reject)
          .then(() => $.ui.invalidate('ui.render'))
          .catch(error => $.ui.log(`redrawing after ${path} failed (${String(error)})`, { to: 'debug' }))
      })
    })
    memo.set(key, job)
  }
  return job
}

// 83 seconds as "1:23"; a length the file does not give (ffprobe's N/A) as "?".
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds)) return '?'
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
