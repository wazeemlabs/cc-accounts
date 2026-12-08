// Pictures under tool rows: which calls hold one, and the box that keeps a
// picture's shape, since the terminal stretches it to fill the box.
import { describe, expect, test } from 'claude-code/testing'
import { MAX_COLUMNS, MAX_ROWS, boxFor, clock, kindOf, mediaPaths } from '../hooks/media-files'
import { FRAME_SIDE, frameSize } from '../hooks/players'

const done = { isRunning: false, isErrored: false }

describe('which calls hold media', () => {
  test('a SendUserFile gives its pictures, videos and sounds and skips the rest', () => {
    const call = { ...done, tool: 'SendUserFile', input: { files: ['a.PNG', 'report.pdf', '/x/b.jpeg', 'c.mov', 'd.MP3', 'e.wav'] } }
    expect(mediaPaths(call)).toEqual(['a.PNG', '/x/b.jpeg', 'c.mov', 'd.MP3', 'e.wav'])
    expect(['a.PNG', 'c.mov', 'd.MP3', 'report.pdf'].map(kindOf)).toEqual(['image', 'video', 'audio', undefined])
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
  })
})
