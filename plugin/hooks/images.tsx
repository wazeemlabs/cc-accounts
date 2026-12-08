// Pictures Claude sends (SendUserFile) or reads (Read) are drawn under the
// tool's transcript row: real pixels where the terminal has the kitty
// graphics protocol (Ghostty, kitty), the path where it does not. macOS only:
// sips gives each picture's size and turns other formats into the PNG file
// an Image reads.
import type { EngineInterface, On } from 'claude-code'

const IMAGE = /\.(png|jpe?g|gif|webp|heic|tiff?|bmp)$/i
export const MAX_COLUMNS = 80
export const MAX_ROWS = 28
// A terminal cell is about twice as tall as it is wide.
const CELL_ASPECT = 2.1
// Longest side of the copy drawn: enough for 80 columns on a Retina screen.
const LONG_SIDE = '1600'

type Prepared = { png: string; width: number; height: number; generation: number }
type Call = { tool: string; input: unknown; isRunning: boolean; isErrored: boolean }

// The transcript redraws often: each picture is prepared once per path and
// modification time, a failure too, so a bad file runs sips once, not at
// every redraw; a changed file is tried again.
const prepared = new Map<string, Promise<Prepared | undefined>>()
let cacheDir: Promise<string> | undefined

// The per-user cache folder macOS gives every process, so no other user
// reads or plants the copies.
function cache($: EngineInterface): Promise<string> {
  cacheDir ??= (async () => {
    const found = await $.process.run(['getconf', 'DARWIN_USER_CACHE_DIR'])
    const base = found.stdout.trim()
    if (found.exitCode !== 0 || base === '') throw new Error('getconf gave no user cache folder')
    const dir = `${base.replace(/\/$/, '')}/cc-accounts-images`
    const made = await $.process.run(['mkdir', '-p', dir])
    if (made.exitCode !== 0) throw new Error(`could not make ${dir}: ${made.stderr.trim()}`)
    return dir
  })()
  return cacheDir
}

async function prepare($: EngineInterface, path: string): Promise<Prepared | undefined> {
  const stat = await $.fs.stat(path)
  if (stat.kind !== 'file') return undefined
  const key = `${path}\0${stat.mtimeMs}`
  let job = prepared.get(key)
  if (job === undefined) {
    job = (async () => {
      const generation = Math.round(stat.mtimeMs)
      let png = path
      if (!/\.png$/i.test(path)) {
        png = `${await cache($)}/${path.replace(/[^A-Za-z0-9._-]/g, '_').slice(-180)}-${generation}.png`
        const made = await $.process.run(['sips', '-s', 'format', 'png', '-Z', LONG_SIDE, path, '--out', png])
        if (made.exitCode !== 0) throw new Error(`sips could not convert ${path}: ${made.stderr.trim()}`)
      }
      const dims = await $.process.run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', png])
      // sips prints machine lines: "  pixelWidth: 1600".
      const width = Number(/pixelWidth: (\d+)/.exec(dims.stdout)?.[1])
      const height = Number(/pixelHeight: (\d+)/.exec(dims.stdout)?.[1])
      if (!(width > 0 && height > 0)) throw new Error(`sips gave no size for ${png}`)
      return { png, width, height, generation }
    })()
    prepared.set(key, job)
  }
  return job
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

// The picture paths of a finished call, as the model wrote them.
export function imagePaths(call: Call): string[] {
  if (call.isRunning || call.isErrored) return []
  const args = (call.input ?? {}) as { files?: unknown; file_path?: unknown }
  if (call.tool === 'SendUserFile' && Array.isArray(args.files)) {
    return args.files.filter((f): f is string => typeof f === 'string' && IMAGE.test(f))
  }
  if (call.tool === 'Read' && typeof args.file_path === 'string' && IMAGE.test(args.file_path)) {
    return [args.file_path]
  }
  return []
}

// The row, then one Image per picture its calls hold.
async function draw($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], row: unknown, calls: readonly Call[]) {
  const paths = calls.flatMap(imagePaths)
  if (paths.length === 0) return row
  const { Box, Image, Text } = $.ui.resolve(e)
  const cwd = await $.session.cwd()
  const items = []
  for (const path of paths) {
    const absolute = path.startsWith('/') ? path : `${cwd}/${path}`
    try {
      const p = await prepare($, absolute)
      if (p === undefined) continue
      const box = boxFor(p.width, p.height)
      items.push(
        <Image source={{ file: p.png, format: 'png', generation: p.generation }}
          columns={box.columns} rows={box.rows} alt={absolute} />,
      )
    } catch (error) {
      items.push(<Text dimColor>cc-accounts: {absolute} not drawn ({String(error)})</Text>)
    }
  }
  return (
    <Box flexDirection="column">
      {row}
      {items}
    </Box>
  )
}

// Asked once per load: the transcript draws rows many times a second.
let onMac: Promise<boolean> | undefined
function isMac($: EngineInterface): Promise<boolean> {
  onMac ??= $.session.info().then(info => info.platform === 'macos')
  return onMac
}

export function registerImages(on: On): void {
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const row = await next(e)
    return (await isMac($)) ? draw($, e, row, [e.props]) : row
  })

  // Reads fold into one count line. An unfolded group's rows are ToolUse
  // rows, drawn by the hook above, so only a folded group draws here.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const row = await next(e)
    if (e.props.isExpanded || !(await isMac($))) return row
    return draw($, e, row, e.props.calls)
  })
}
