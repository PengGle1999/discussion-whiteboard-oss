import { describe, expect, it } from 'vitest'
import { safeDisplayFileName } from './safeDisplayFileName'

describe('safeDisplayFileName', () => {
  it.each([
    '',
    '.',
    '..',
    'C:\\',
    'C:\\private-directory\\',
    '\\\\private-server',
    '\\\\private-server\\private-share',
    '\\\\private-server\\private-share\\',
    '/home/private-directory/',
  ])('fails closed for an empty, root, dot, or trailing-directory path: %s', (fileName) => {
    const result = safeDisplayFileName(fileName)

    expect(result).toBe('unnamed-attachment')
    expect(result).not.toMatch(/private-directory|private-server|private-share|^[A-Za-z]:$/)
  })

  it.each([
    ['plain-file.txt', 'plain-file.txt'],
    ['C:\\private-directory\\windows-file.bin', 'windows-file.bin'],
    ['\\\\private-server\\private-share\\unc-file.bin', 'unc-file.bin'],
    ['/home/private-directory/posix-file.bin', 'posix-file.bin'],
  ])('retains only a normal basename for %s', (fileName, expected) => {
    const result = safeDisplayFileName(fileName)

    expect(result).toBe(expected)
    expect(result).not.toMatch(/private-directory|private-server|private-share/)
  })
})
