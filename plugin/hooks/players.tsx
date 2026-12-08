// Videos and sounds Claude sends (SendUserFile) get a row under the tool's
// row with a play button; one plays at a time. A video plays in a pane of its
// own (PLAYER), not in its row: a finished row is printed into the terminal's
// scrollback, where nothing can repaint it. ffmpeg writes its frames, at FPS,
// to one raw file it renames over the last (so a frame is never read half
// written), the pane's Image is swapped to each new one (`$.ui.blit`), and
// ffmpeg plays the sound. Ghostty and kitty draw it; elsewhere the pane shows
// the path. A sound plays with afplay, or with ffmpeg for a format afplay
// cannot read (Ogg, Opus).
import type { EngineInterface, ImageBlitArgs, ImageSource, On, RenderElement } from 'claude-code'
import { boxFor, cache, cacheName, clock, isMissing, once } from './media-files'

const FPS = 12
// What afplay (Core Audio) reads; any other sound goes through ffmpeg.
const AFPLAY = /\.(mp3|wav|m4a|aac|flac|aiff?|caf)$/i
// The decoded frame's longest side: 80 columns of a Retina terminal show
// about 640 pixels, and a frame stays under a megabyte.
export const FRAME_SIDE = 640
export const PLAYER = 'cc-accounts-player'
// Swaps refused in a row before playing stops: a resize refuses a few until
// the pane is drawn at its new size; a pane gone refuses every one.
const REFUSALS_TO_STOP = FPS * 2

type Video = { poster: string; width: number; height: number; seconds: number; hasSound: boolean; frame: { width: number; height: number } }
// What plays now: `id` is its row and file, so the same file sent twice
// plays in the row pressed alone.
type Playing = { id: string; stop: () => void; isStopped: boolean }
// What the player pane shows: the video, and the source and box it last
// drew, so a redraw of the pane keeps the current frame.
type Showing = { path: string; video: Video; source: ImageSource; box: { columns: number; rows: number } }

const videos = new Map<string, Promise<Video>>()
const sounds = new Map<string, Promise<number>>()
let playing: Playing | undefined
let showing: Showing | undefined

// The frame ffmpeg decodes to: within FRAME_SIDE a side, the picture's
// shape, even sides (what the scaler and rgb24 need).
export function frameSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, FRAME_SIDE / Math.max(width, height))
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2)
  return { width: even(width), height: even(height) }
}

async function probeVideo($: EngineInterface, path: string, mtime: number): Promise<Video> {
  const probed = await $.process.run([
    'ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', path,
  ])
  if (probed.exitCode !== 0) throw new Error(`ffprobe could not read it: ${probed.stderr.trim()}`)
  const info = JSON.parse(probed.stdout) as {
    streams?: { codec_type?: string; width?: number; height?: number }[]
    format?: { duration?: string }
  }
  const picture = info.streams?.find(s => s.codec_type === 'video')
  if (!(picture?.width && picture.height)) throw new Error('it has no picture')
  const frame = frameSize(picture.width, picture.height)
  const poster = cacheName(await cache($), path, mtime, '-poster.png')
  const made = await $.process.run([
    'ffmpeg', '-v', 'error', '-y', '-threads', '2', '-i', path, '-frames:v', '1', '-vf', `scale=${frame.width}:${frame.height}`, poster,
  ])
  if (made.exitCode !== 0) throw new Error(`ffmpeg could not take its first frame: ${made.stderr.trim()}`)
  return {
    poster,
    width: picture.width,
    height: picture.height,
    seconds: Number(info.format?.duration ?? Number.NaN),
    hasSound: info.streams?.some(s => s.codec_type === 'audio') ?? false,
    frame,
  }
}

async function probeSound($: EngineInterface, path: string): Promise<number> {
  if (!AFPLAY.test(path)) {
    const probed = await $.process.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', path])
    if (probed.exitCode !== 0) throw new Error(`ffprobe could not read it: ${probed.stderr.trim()}`)
    return Number((JSON.parse(probed.stdout) as { format?: { duration?: string } }).format?.duration ?? Number.NaN)
  }
  const found = await $.process.run(['afinfo', path])
  if (found.exitCode !== 0) throw new Error(`afinfo could not read it: ${found.stderr.trim()}`)
  // afinfo prints a machine line: "estimated duration: 12.345 sec".
  return Number(/estimated duration: ([\d.]+)/.exec(found.stdout)?.[1] ?? Number.NaN)
}

// How a sound plays: afplay where it reads the format, else ffmpeg's
// AudioToolbox output.
export function soundPlayer(path: string): string[] {
  return AFPLAY.test(path)
    ? ['afplay', path]
    : ['ffmpeg', '-v', 'error', '-nostdin', '-i', path, '-vn', '-f', 'audiotoolbox', '-']
}

function stopPlaying(): void {
  if (playing === undefined) return
  playing.isStopped = true
  playing.stop()
  playing = undefined
}

// Runs a child until it ends or is stopped; `ended` runs either way. A
// child that fails on its own is logged with the end of what it wrote.
function run($: EngineInterface, id: string, path: string, argv: string[], ended: () => Promise<void>): Playing {
  stopPlaying()
  const child = $.process.spawn({ argv })
  const mine: Playing = { id, stop: () => { void child.return(undefined as never) }, isStopped: false }
  playing = mine
  $.ui.invalidate('ui.render')
  void (async () => {
    let said = ''
    try {
      let step = await child.next()
      while (!step.done) {
        if (step.value.stream === 'stderr') said = (said + step.value.text).slice(-400)
        step = await child.next()
      }
      const end = step.value
      if (!mine.isStopped && (end.code !== 0 || end.signal !== null)) {
        $.ui.log(`playing ${path} failed (${end.signal ?? `exit ${end.code}`}): ${said.trim()}`)
      }
    } catch (error) {
      if (!mine.isStopped) $.ui.log(`playing ${path} failed (${String(error)})`)
    } finally {
      mine.isStopped = true
      if (playing === mine) playing = undefined
      await ended().catch(error => $.ui.log(`after playing ${path}: ${String(error)}`))
      $.ui.invalidate('ui.render')
    }
  })()
  return mine
}

function playVideo($: EngineInterface, id: string, path: string, video: Video): void {
  void (async () => {
    const { width, height } = video.frame
    const frame = cacheName(await cache($), path, Date.now(), '-playing.rgb')
    // This playback's own: a later one replaces it, and this one's end must
    // then leave the pane to it.
    const show: Showing = { path, video, source: { file: video.poster, format: 'png' }, box: boxFor(video.width, video.height) }
    showing = show
    const opened = await $.ui.open({ id: PLAYER, title: path.split('/').pop() ?? path, rows: show.box.rows + 2 })
    if (!opened.isPlaced) {
      if (showing === show) showing = undefined
      $.ui.log(`no room to play ${path}: ${opened.reason}`)
      return
    }
    const argv = [
      // Two decode threads: the same CPU as ffmpeg's default, half its memory.
      'ffmpeg', '-v', 'error', '-nostdin', '-y', '-threads', '2', '-re', '-i', path,
      '-map', '0:v:0', '-vf', `fps=${FPS},scale=${width}:${height}:flags=fast_bilinear`, '-pix_fmt', 'rgb24', '-c:v', 'rawvideo',
      '-f', 'image2', '-update', '1', '-atomic_writing', '1', frame,
      ...(video.hasSound ? ['-map', '0:a:0', '-f', 'audiotoolbox', '-'] : []),
    ]
    let generation = 0
    let seen = false
    let refusals = 0
    const ticks = $.clock.every(Math.round(1000 / FPS), () => {
      void (async () => {
        // Until ffmpeg writes its first frame there is no file: not an error.
        if (!seen) seen = await $.fs.stat(frame).then(stat => stat.kind === 'file', error => {
          if (isMissing(error)) return false
          throw error
        })
        // A tick under way when playing stopped must not swap in a frame.
        if (!seen || mine.isStopped || showing !== show) return
        generation += 1
        const source: ImageSource = { file: frame, format: 'rgb', width, height, generation }
        const swapped = await $.ui.blit({ requestId: PLAYER, key: 'video', source, ...show.box })
        if (swapped.deny === undefined) {
          refusals = 0
          show.source = source
          return
        }
        refusals += 1
        if (refusals === REFUSALS_TO_STOP && !mine.isStopped) {
          $.ui.log(`${path} stopped: the player cannot show it (${swapped.deny})`, { to: 'debug' })
          if (playing === mine) stopPlaying()
        }
      })().catch(error => $.ui.log(`a frame of ${path} failed (${String(error)})`, { to: 'debug' }))
    })
    const mine = run($, id, path, argv, async () => {
      ticks.cancel()
      if (showing === show) {
        showing = undefined
        await $.ui.close({ id: PLAYER })
      }
      await $.process.run(['rm', '-f', frame])
    })
  })().catch(error => $.ui.log(`could not play ${path} (${String(error)})`))
}

// The player pane: the playing video, fitted to the pane's width, and a stop
// button. Closing the pane stops it.
export function registerPlayer(on: On): void {
  on('ui.render', { component: 'Pane', requestId: PLAYER }, ($, e) => {
    const { Box, Button, Image, Text } = $.ui.resolve(e)
    if (showing === undefined) return <Text dimColor>Nothing is playing.</Text>
    const { path, video } = showing
    // The box blits must name: refit at each draw, kept for the next swap.
    showing.box = boxFor(video.width, video.height, e.props.bodyColumns)
    return (
      <Box flexDirection="column">
        <Image key="video" source={showing.source} columns={showing.box.columns} rows={showing.box.rows} alt={path} />
        <Button key="stop" onPress={() => stopPlaying()}>■ stop <Text dimColor>{clock(video.seconds)}</Text></Button>
      </Box>
    )
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PLAYER && showing !== undefined) stopPlaying()
    return next(e)
  })
}

// The row of a video or a sound: its poster or name, and a press that plays
// or stops it.
export async function playerRow(
  $: EngineInterface,
  e: Parameters<EngineInterface['ui']['resolve']>[0],
  path: string,
  kind: 'video' | 'audio',
  requestId: string,
): Promise<RenderElement | null> {
  const { Box, Button, Image, Text } = $.ui.resolve(e)
  const name = path.split('/').pop() ?? path
  const id = `${requestId}\0${path}`
  const isPlaying = playing?.id === id
  // Read at the press, not the draw: a row not yet redrawn after its file
  // ended still starts it.
  const toggle = (start: () => void) => () => (playing?.id === id ? stopPlaying() : start())
  const label = (seconds: number) => <>{isPlaying ? '■ stop' : '▶ play'} {name} <Text dimColor>{clock(seconds)}</Text></>
  if (kind === 'audio') {
    const seconds = await once($, sounds, path, () => probeSound($, path))
    if (seconds === undefined) return null
    return (
      <Button key={`play-${path}`} onPress={toggle(() => { run($, id, path, soundPlayer(path), async () => {}) })}>
        {label(seconds)}
      </Button>
    )
  }
  const video = await once($, videos, path, mtime => probeVideo($, path, mtime))
  if (video === undefined) return null
  const { columns, rows } = boxFor(video.width, video.height)
  return (
    <Box flexDirection="column">
      <Image source={{ file: video.poster, format: 'png' }} columns={columns} rows={rows} alt={path} />
      <Button key={`play-${path}`} onPress={toggle(() => playVideo($, id, path, video))}>
        {label(video.seconds)}
      </Button>
    </Box>
  )
}
