// Pictures under tool rows: which calls hold one, and the box that keeps a
// picture's shape, since the terminal stretches it to fill the box.
import { describe, expect, test } from 'claude-code/testing'
import { MAX_COLUMNS, MAX_ROWS, boxFor, cacheName, clock, isMissing, kindOf, mediaPaths, once, pathHash } from '../hooks/media-files'
import { FRAME_SIDE, frameSize, soundPlayer } from '../hooks/players'

const done = { isRunning: false, isErrored: false }

describe('which calls hold media', () => {
  test('a SendUserFile gives its pictures, videos and sounds and skips the rest', () => {
    const call = { ...done, tool: 'SendUserFile', input: { files: ['a.PNG', 'report.pdf', '/x/b.jpeg', 'c.mov', 'd.MP3', 'e.wav'] } }
    expect(mediaPaths(call)).toEqual(['a.PNG', '/x/b.jpeg', 'c.mov', 'd.MP3', 'e.wav'])
    expect(['a.PNG', 'c.mov', 'd.MP3', 'report.pdf'].map(kindOf)).toEqual(['image', 'video', 'audio', undefined])
  })

  test('a SendUserFile is read by the paths its result resolved, when it has them', () => {
    const call = {
      ...done, tool: 'SendUserFile', input: { files: ['shot.png', 'notes.md'] },
      output: { attachments: [{ path: '/work/shot.png' }, { path: '/work/notes.md' }, null, { path: 3 }] },
    }
    expect(mediaPaths(call)).toEqual(['/work/shot.png'])
  })

  test('a Read gives its file only when it is a picture', () => {
    expect(mediaPaths({ ...done, tool: 'Read', input: { file_path: '/s/still.webp' } })).toEqual(['/s/still.webp'])
    expect(mediaPaths({ ...done, tool: 'Read', input: { file_path: '/s/notes.md' } })).toEqual([])
    expect(mediaPaths({ ...done, tool: 'Read', input: { file_path: '/s/film.mp4' } })).toEqual([])
  })

  test('a running or failed call, another tool, or a malformed input gives none', () => {
    const read = { tool: 'Read', input: { file_path: 'a.png' } }
    expect(mediaPaths({ ...read, isRunning: true, isErrored: false })).toEqual([])
    expect(mediaPaths({ ...read, isRunning: false, isErrored: true })).toEqual([])
    expect(mediaPaths({ ...done, tool: 'Write', input: { file_path: 'a.png' } })).toEqual([])
    expect(mediaPaths({ ...done, tool: 'SendUserFile', input: { files: 'a.png' } })).toEqual([])
    expect(mediaPaths({ ...done, tool: 'Read', input: undefined })).toEqual([])
  })
})

describe('the box a picture is drawn in', () => {
  test('a wide picture takes the full width and the rows its shape needs', () => {
    // 1600x900 at 80 columns: 80 * 900 / 1600 / 2.1 = 21.4 rows.
    expect(boxFor(1600, 900)).toEqual({ columns: 80, rows: 21 })
  })

  test('a tall picture is held to the row limit and narrowed to keep its shape', () => {
    // 270x480: 28 rows * 2.1 * 270 / 480 = 33.1 columns.
    expect(boxFor(270, 480)).toEqual({ columns: 33, rows: MAX_ROWS })
  })

  test('a narrower pane holds the box to its width, keeping the shape', () => {
    // 1600x900 in 40 columns: 40 * 900 / 1600 / 2.1 = 10.7 rows.
    expect(boxFor(1600, 900, 40)).toEqual({ columns: 40, rows: 11 })
    expect(boxFor(1600, 900, 200)).toEqual({ columns: MAX_COLUMNS, rows: 21 })
    expect(boxFor(1600, 900, 0).columns).toBe(1)
  })

  test('extreme shapes stay within 1 cell and the limits', () => {
    expect(boxFor(10000, 1)).toEqual({ columns: MAX_COLUMNS, rows: 1 })
    expect(boxFor(1, 10000)).toEqual({ columns: 1, rows: MAX_ROWS })
  })
})

describe('playing', () => {
  test('a frame keeps its shape within the frame side, with even sides', () => {
    expect(frameSize(1920, 1080)).toEqual({ width: FRAME_SIDE, height: 360 })
    expect(frameSize(1080, 1920)).toEqual({ width: 360, height: FRAME_SIDE })
    // 333x201 is small enough to keep, rounded to even sides.
    expect(frameSize(333, 201)).toEqual({ width: 334, height: 202 })
    expect(frameSize(5000, 3)).toEqual({ width: FRAME_SIDE, height: 2 })
  })

  test('a length reads as minutes and seconds', () => {
    expect([0, 9.6, 83, 3600].map(clock)).toEqual(['0:00', '0:10', '1:23', '60:00'])
    // ffprobe's "N/A" and a missing length read as unknown, not "NaN:NaN".
    expect([Number('N/A'), Number.NaN, Infinity].map(clock)).toEqual(['?', '?', '?'])
  })

  test('afplay plays what Core Audio reads, ffmpeg the rest', () => {
    expect(soundPlayer('/a/take.WAV')).toEqual(['afplay', '/a/take.WAV'])
    expect(soundPlayer('/a/voice.ogg')[0]).toBe('ffmpeg')
    expect(soundPlayer('/a/voice.opus')).toContain('audiotoolbox')
  })
})

describe('the copies in the temporary folder', () => {
  test('two paths that read alike once sanitised still get their own copy', () => {
    expect(cacheName('/t', '/a/b.jpg', 1, '.png')).not.toBe(cacheName('/t', '/a_b.jpg', 1, '.png'))
    expect(cacheName('/t', '/x/y/still.heic', 42, '.png')).toBe(`/t/${pathHash('/x/y/still.heic')}-still.heic-42.png`)
  })

  test('the hash is 8 hex digits and the same for the same path', () => {
    expect(pathHash('/a')).toMatch(/^[0-9a-f]{8}$/)
    expect(pathHash('/a')).toBe(pathHash('/a'))
    // FNV-1a's published value for the empty input.
    expect(pathHash('')).toBe('811c9dc5')
  })

  test('only a stat that found nothing counts as missing', () => {
    expect(isMissing(new Error('stat /x failed: ENOENT'))).toBe(true)
    expect(isMissing(new Error('stat /x failed: EACCES'))).toBe(false)
    expect(isMissing('ENOENT')).toBe(false)
  })
})

// Lets the promise chains under way run to their end.
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

// An engine with one file, timers the test fires, and a count of redraws.
function engine() {
  const timers: (() => void)[] = []
  const seen = { redraws: 0, logged: [] as string[] }
  const $ = {
    fs: { stat: async () => ({ kind: 'file', mtimeMs: 7 }) },
    clock: { after: (_ms: number, fn: () => void) => { timers.push(fn); return { cancel: () => {} } } },
    ui: { invalidate: () => { seen.redraws++ }, log: (text: string) => { seen.logged.push(text) } },
  } as never
  const fire = async () => {
    for (const fn of timers.splice(0)) fn()
    await settle()
  }
  return { $, fire, seen }
}

describe('a file is prepared once, outside the draw that asked', () => {
  test('the job starts on a timer, not in the draw, and every draw waits on it', async () => {
    const { $, fire, seen } = engine()
    const memo = new Map<string, Promise<number>>()
    let made = 0
    const make = async () => ++made
    const first = once($, memo, '/a.jpg', make)
    const second = once($, memo, '/a.jpg', make)
    await settle()
    expect(made).toBe(0)
    await fire()
    expect([await first, await second]).toEqual([1, 1])
    expect(made).toBe(1)
    // A draw given up while it waited is drawn again.
    expect(seen.redraws).toBe(1)
  })

  test('a failure is kept for the file, so a bad file is not tried at every redraw', async () => {
    const { $, fire, seen } = engine()
    const memo = new Map<string, Promise<number>>()
    let made = 0
    const make = async (): Promise<number> => { made++; throw new Error('sips could not convert it') }
    const first = once($, memo, '/a.jpg', make)
    first.catch(() => {})   // read below, after the timer fires
    await settle()
    await fire()
    await expect(first).rejects.toThrow('sips')
    await expect(once($, memo, '/a.jpg', make)).rejects.toThrow('sips')
    await fire()
    expect(made).toBe(1)
    expect(seen.redraws).toBe(1)
  })
})
