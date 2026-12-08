// Videos and sounds Claude sends (SendUserFile) get a row under the tool's
// row that plays them on a press, one at a time. A video plays in place:
// ffmpeg writes its frames, at FPS, to one raw file it renames over the last
// (so a frame is never read half written), and the row's Image is swapped
// to each new frame (`$.ui.blit`) while ffmpeg plays the sound. Ghostty and
// kitty draw it; elsewhere the row is its text. A sound plays with afplay,
// or with ffmpeg for a format afplay cannot read (Ogg, Opus).
import type { EngineInterface, ImageBlitArgs, RenderElement } from 'claude-code'
import { boxFor, cache, cacheName, clock, isMissing, once } from './media-files'

const FPS = 12
// What afplay (Core Audio) reads; any other sound goes through ffmpeg.
const AFPLAY = /\.(mp3|wav|m4a|aac|flac|aiff?|caf)$/i
// The decoded frame's longest side: 80 columns of a Retina terminal show
// about 640 pixels, and a frame stays under a megabyte.
export const FRAME_SIDE = 640

type Video = { poster: string; width: number; height: number; seconds: number; hasSound: boolean; frame: { width: number; height: number } }
// What plays now: `id` is its row and file, so the same file sent twice
// plays in the row pressed alone.
type Playing = { id: string; stop: () => void; isStopped: boolean }

const videos = new Map<string, Promise<Video>>()
const sounds = new Map<string, Promise<number>>()
let playing: Playing | undefined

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
        $.ui.log(`cc-accounts: playing ${path} failed (${end.signal ?? `exit ${end.code}`}): ${said.trim()}`)
      }
    } catch (error) {
      if (!mine.isStopped) $.ui.log(`cc-accounts: playing ${path} failed (${String(error)})`)
    } finally {
      mine.isStopped = true
      if (playing === mine) playing = undefined
      await ended().catch(error => $.ui.log(`cc-accounts: after playing ${path}: ${String(error)}`))
      $.ui.invalidate('ui.render')
    }
  })()
  return mine
}

function playVideo($: EngineInterface, id: string, path: string, video: Video, requestId: string, key: string): void {
  void (async () => {
    const { columns, rows } = boxFor(video.width, video.height)
    const { width, height } = video.frame
    const frame = cacheName(await cache($), path, Date.now(), '-playing.rgb')
    const argv = [
      // Two decode threads: the same CPU as ffmpeg's default, half its memory.
      'ffmpeg', '-v', 'error', '-nostdin', '-y', '-threads', '2', '-re', '-i', path,
      '-map', '0:v:0', '-vf', `fps=${FPS},scale=${width}:${height}:flags=fast_bilinear`, '-pix_fmt', 'rgb24', '-c:v', 'rawvideo',
      '-f', 'image2', '-update', '1', '-atomic_writing', '1', frame,
      ...(video.hasSound ? ['-map', '0:a:0', '-f', 'audiotoolbox', '-'] : []),
    ]
    let generation = 0
    let seen = false
    const swap = (source: ImageBlitArgs['source']) =>
      $.ui.blit({ requestId, key, source, columns, rows })
    const ticks = $.clock.every(Math.round(1000 / FPS), () => {
      void (async () => {
        // Until ffmpeg writes its first frame there is no file: not an error.
        if (!seen) seen = await $.fs.stat(frame).then(stat => stat.kind === 'file', error => {
          if (isMissing(error)) return false
          throw error
        })
        // A tick that was under way when playing stopped must not cover the
        // first frame put back.
        if (!seen || mine.isStopped) return
        generation += 1
        const swapped = await swap({ file: frame, format: 'rgb', width, height, generation })
        if (swapped.deny !== undefined && !mine.isStopped) {
          // No picture here (another surface, or the row was dropped from
          // the screen): the sound stops with it.
          $.ui.log(`cc-accounts: ${path} cannot play here (${swapped.deny})`)
          if (playing === mine) stopPlaying()
        }
      })().catch(error => $.ui.log(`cc-accounts: a frame of ${path} failed (${String(error)})`))
    })
    const mine = run($, id, path, argv, async () => {
      ticks.cancel()
      await swap({ file: video.poster, format: 'png', generation: Date.now() })
      await $.process.run(['rm', '-f', frame])
    })
  })().catch(error => $.ui.log(`cc-accounts: could not play ${path} (${String(error)})`))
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
  const key = `video-${path}`
  const { columns, rows } = boxFor(video.width, video.height)
  return (
    <Box flexDirection="column">
      <Image key={key} source={{ file: video.poster, format: 'png' }} columns={columns} rows={rows} alt={path} />
      <Button key={`play-${path}`} onPress={toggle(() => playVideo($, id, path, video, requestId, key))}>
        {label(video.seconds)}
      </Button>
    </Box>
  )
}
