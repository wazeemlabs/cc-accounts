// Pictures under tool rows: which calls hold one, and the box that keeps a
// picture's shape, since the terminal stretches it to fill the box.
import { describe, expect, test } from 'claude-code/testing'
import { MAX_COLUMNS, MAX_ROWS, boxFor, imagePaths } from '../hooks/images'

const done = { isRunning: false, isErrored: false }

describe('which calls hold pictures', () => {
  test('a SendUserFile gives its picture files and skips the rest', () => {
    const call = { ...done, tool: 'SendUserFile', input: { files: ['a.PNG', 'report.pdf', '/x/b.jpeg', 'c.heic'] } }
    expect(imagePaths(call)).toEqual(['a.PNG', '/x/b.jpeg', 'c.heic'])
  })

  test('a Read gives its file only when it is a picture', () => {
    expect(imagePaths({ ...done, tool: 'Read', input: { file_path: '/s/still.webp' } })).toEqual(['/s/still.webp'])
    expect(imagePaths({ ...done, tool: 'Read', input: { file_path: '/s/notes.md' } })).toEqual([])
  })

  test('a running or failed call, another tool, or a malformed input gives none', () => {
    const read = { tool: 'Read', input: { file_path: 'a.png' } }
    expect(imagePaths({ ...read, isRunning: true, isErrored: false })).toEqual([])
    expect(imagePaths({ ...read, isRunning: false, isErrored: true })).toEqual([])
    expect(imagePaths({ ...done, tool: 'Write', input: { file_path: 'a.png' } })).toEqual([])
    expect(imagePaths({ ...done, tool: 'SendUserFile', input: { files: 'a.png' } })).toEqual([])
    expect(imagePaths({ ...done, tool: 'Read', input: undefined })).toEqual([])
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
