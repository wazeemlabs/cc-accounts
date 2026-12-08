// Pictures, videos and sounds Claude sends (SendUserFile), and pictures it
// reads (Read), are drawn under the tool's transcript row: real pixels where
// the terminal has the kitty graphics protocol (Ghostty, kitty), the path
// where it does not. macOS only: sips sizes pictures and turns other formats
// into the PNG file an Image reads; videos and sounds are players.tsx's.
import type { EngineInterface, On, RenderElement } from 'claude-code'
import { boxFor, cache, cacheName, kindOf, mediaPaths, once, type Call } from './media-files'
import { playerRow, registerPlayer } from './players'

// Longest side of the copy drawn: enough for 80 columns on a Retina screen.
const LONG_SIDE = '1600'

type Prepared = { png: string; width: number; height: number; generation: number }

const pictures = new Map<string, Promise<Prepared>>()

async function preparePicture($: EngineInterface, path: string, mtime: number): Promise<Prepared> {
  let png = path
  if (!/\.png$/i.test(path)) {
    png = cacheName(await cache($), path, mtime, '.png')
    const made = await $.process.run(['sips', '-s', 'format', 'png', '-Z', LONG_SIDE, path, '--out', png])
    if (made.exitCode !== 0) throw new Error(`sips could not convert it: ${made.stderr.trim()}`)
  }
  const dims = await $.process.run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', png])
  // sips prints machine lines: "  pixelWidth: 1600".
  const width = Number(/pixelWidth: (\d+)/.exec(dims.stdout)?.[1])
  const height = Number(/pixelHeight: (\d+)/.exec(dims.stdout)?.[1])
  if (!(width > 0 && height > 0)) throw new Error(`sips gave no size for ${png}`)
  return { png, width, height, generation: mtime }
}

async function pictureRow($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], path: string): Promise<RenderElement | null> {
  const { Image } = $.ui.resolve(e)
  const p = await once($, pictures, path, mtime => preparePicture($, path, mtime))
  if (p === undefined) return null
  const box = boxFor(p.width, p.height)
  return <Image source={{ file: p.png, format: 'png', generation: p.generation }} columns={box.columns} rows={box.rows} alt={path} />
}

// The row, then what each media file of its finished calls draws.
async function draw(
  $: EngineInterface,
  e: Parameters<EngineInterface['ui']['resolve']>[0],
  row: RenderElement,
  calls: readonly Call[],
  requestId: string | undefined,
): Promise<RenderElement> {
  const written = calls.flatMap(mediaPaths)
  if (written.length === 0) return row
  const { Box, Text } = $.ui.resolve(e)
  const cwd = await $.session.cwd()
  // Once each: a file sent twice in one call would give two elements one key.
  const paths = [...new Set(written.map(path => (path.startsWith('/') ? path : `${cwd}/${path}`)))]
  // Prepared side by side: a first draw of several files waits for the
  // slowest, not their sum.
  const items = await Promise.all(paths.map(async (path): Promise<RenderElement | null> => {
    const kind = kindOf(path)
    try {
      if (kind === 'image') return await pictureRow($, e, path)
      // A player swaps frames into its own row, so it needs the row's id.
      if (kind !== undefined && requestId !== undefined) return await playerRow($, e, path, kind, requestId)
      return null
    } catch (error) {
      return <Text dimColor>cc-accounts: {path} not drawn ({String(error)})</Text>
    }
  }))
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
  registerPlayer(on)

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const row = await next(e)
    return (await isMac($)) ? draw($, e, row, [e.props], e.props.tool_use_id) : row
  })

  // Reads fold into one count line. An unfolded group's rows are ToolUse
  // rows, drawn by the hook above, so only a folded group draws here; it
  // holds pictures alone, as a Read reads no video or sound.
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const row = await next(e)
    if (e.props.isExpanded || !(await isMac($))) return row
    return draw($, e, row, e.props.calls, undefined)
  })
}
