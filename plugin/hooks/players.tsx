// Videos and sounds Claude sends (SendUserFile) get a row under the tool's
// row that plays them on a press, one at a time. A video plays in place:
// ffmpeg writes its frames, at FPS, to one raw file it renames over the last
// (so a frame is never read half written), and the row's Image is swapped
// to each new frame (`$.ui.blit`) while ffmpeg plays the sound. Ghostty and
// kitty draw it; elsewhere the row is its text. A sound plays with afplay.
import type { EngineInterface } from 'claude-code'
import { boxFor, cache, cacheName, clock, once } from './media-files'

const FPS = 12
// The decoded frame's longest side: 80 columns of a Retina terminal show
// about 640 pixels, and a frame stays under a megabyte.
export const FRAME_SIDE = 640

type Video = { poster: string; width: number; height: number; seconds: number; hasSound: boolean; frame: { width: number; height: number } }
type Playing = { path: string; stop: () => void }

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
  const poster = cacheName(await cache($), path, mtime, '-poster.png')
  const made = await $.process.run([
    'ffmpeg', '-v', 'error', '-y', '-threads', '2', '-i', path, '-frames:v', '1', '-vf', `scale=${FRAME_SIDE}:-2:force_original_aspect_ratio=decrease`, poster,
  ])
  if (made.exitCode !== 0) throw new Error(`ffmpeg could not take its first frame: ${made.stderr.trim()}`)
  return {
    poster,
    width: picture.width,
    height: picture.height,
    seconds: Number(info.format?.duration ?? 0),
    hasSound: info.streams?.some(s => s.codec_type === 'audio') ?? false,
    frame: frameSize(picture.width, picture.height),
  }
}

async function probeSound($: EngineInterface, path: string): Promise<number> {
  const found = await $.process.run(['afinfo', path])
  if (found.exitCode !== 0) throw new Error(`afinfo could not read it: ${found.stderr.trim()}`)
  // afinfo prints a machine line: "estimated duration: 12.345 sec".
  return Number(/estimated duration: ([\d.]+)/.exec(found.stdout)?.[1] ?? 0)
}

function stopPlaying(): void {
  playing?.stop()
  playing = undefined
}

// Runs a child until it ends or `stop` is called; `ended` runs either way.
function run($: EngineInterface, path: string, argv: string[], ended: () => Promise<void>): void {
  stopPlaying()
  const child = $.process.spawn({ argv })
  const mine: Playing = { path, stop: () => { void child.return(undefined as never) } }
  playing = mine
  $.ui.invalidate('ui.render')
  void (async () => {
    try {
      for await (const _ of child) { /* the player writes nothing we read */ }
    } catch (error) {
      $.ui.log(`cc-accounts: playing ${path} failed (${String(error)})`)
    } finally {
      if (playing === mine) playing = undefined
      await ended().catch(error => $.ui.log(`cc-accounts: after playing ${path}: ${String(error)}`))
      $.ui.invalidate('ui.render')
    }
  })()
}

function playVideo($: EngineInterface, path: string, video: Video, requestId: string, key: string): void {
  void (async () => {
    const { columns, rows } = boxFor(video.width, video.height)
    const { width, height } = video.frame
    const frame = cacheName(await cache($), path, Date.now(), '-playing.rgb')
    const argv = [
      // Two decode threads: the same CPU as ffmpeg's default, half its memory.
      'ffmpeg', '-v', 'error', '-y', '-threads', '2', '-re', '-i', path,
      '-map', '0:v:0', '-vf', `fps=${FPS},scale=${width}:${height}:flags=fast_bilinear`, '-pix_fmt', 'rgb24', '-c:v', 'rawvideo',
      '-f', 'image2', '-update', '1', '-atomic_writing', '1', frame,
      ...(video.hasSound ? ['-map', '0:a:0', '-f', 'audiotoolbox', '-'] : []),
    ]
    let generation = 0
    let seen = false
    const swap = (source: Parameters<EngineInterface['ui']['blit']>[0]['source']) =>
      $.ui.blit({ requestId, key, source, columns, rows })
    const stopTicks = $.clock.every(Math.round(1000 / FPS), () => {
      void (async () => {
        if (!seen) seen = (await $.fs.stat(frame)).kind === 'file'
        if (!seen) return
        generation += 1
        const swapped = await swap({ file: frame, format: 'rgb', width, height, generation })
        if (swapped.deny !== undefined) {
          // No picture here (another terminal, or it was scrolled away and
          // dropped): stop the sound with it.
          $.ui.log(`cc-accounts: ${path} cannot play here (${swapped.deny})`)
          stopTicks()
          if (playing?.path === path) stopPlaying()
        }
      })()
    })
    run($, path, argv, async () => {
      stopTicks()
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
): Promise<unknown> {
  const { Box, Button, Image, Text } = $.ui.resolve(e)
  const name = path.split('/').pop() ?? path
  const isPlaying = playing?.path === path
  const toggle = (start: () => void) => () => (isPlaying ? stopPlaying() : start())
  if (kind === 'audio') {
    const seconds = await once($, sounds, path, () => probeSound($, path))
    if (seconds === undefined) return null
    return (
      <Button key={`play-${path}`} onPress={toggle(() => run($, path, ['afplay', path], async () => {}))}>
        {isPlaying ? '■ stop' : '▶ play'} {name} <Text dimColor>{clock(seconds)}</Text>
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
      <Button key={`play-${path}`} onPress={toggle(() => playVideo($, path, video, requestId, key))}>
        {isPlaying ? '■ stop' : '▶ play'} {name} <Text dimColor>{clock(video.seconds)}</Text>
      </Button>
    </Box>
  )
}
