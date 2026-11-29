import { describe, expect, it } from 'vitest'
import { classifyContent, type ContentClass } from './contentClassifier'

const metadata = (fileName: string, mimeType: string) => ({ fileName, mimeType })
const bytes = (...values: number[]) => new Uint8Array(values)
const utf8 = (value: string) => new TextEncoder().encode(value)

describe('classifyContent', () => {
  it.each([
    ['image.png', 'image/png', bytes(137, 80, 78, 71, 13, 10, 26, 10)],
    ['photo.jpeg', 'image/jpeg', bytes(255, 216, 255, 224)],
    ['old.gif', 'image/gif', utf8('GIF87a')],
    ['new.gif', 'image/gif', utf8('GIF89a')],
    ['asset.webp', 'image/webp', bytes(82, 73, 70, 70, 1, 2, 3, 4, 87, 69, 66, 80)],
  ] as const)('accepts matching supported image %s', (fileName, mimeType, leadingBytes) => {
    expect(classifyContent(metadata(fileName, mimeType), leadingBytes, true)).toBe('image')
  })

  it('uses a supported MIME or final-dot lowercase extension as the image candidate', () => {
    const png = bytes(137, 80, 78, 71, 13, 10, 26, 10)

    expect(classifyContent(metadata('IMAGE.PNG', ''), png, true)).toBe('image')
    expect(classifyContent(metadata('download', 'image/png'), png, true)).toBe('image')
    expect(classifyContent(metadata('archive.tar.PNG', ''), png, true)).toBe('image')
    expect(classifyContent(metadata('.png', ''), png, true)).toBe('unavailable')
  })

  it('fails closed when a supported image candidate does not match its signature', () => {
    expect(classifyContent(metadata('image.png', 'image/png'), utf8('<script>'), true)).toBe('suspicious')
    expect(classifyContent(metadata('photo.jpg', 'image/jpeg'), bytes(137, 80, 78, 71, 13, 10, 26, 10), true)).toBe('suspicious')
  })

  it('fails closed when image MIME and extension identify different supported formats', () => {
    const png = bytes(137, 80, 78, 71, 13, 10, 26, 10)
    const jpeg = bytes(255, 216, 255)

    expect(classifyContent(metadata('image.png', 'image/jpeg'), png, true)).toBe('suspicious')
    expect(classifyContent(metadata('image.png', 'image/jpeg'), jpeg, true)).toBe('suspicious')
  })

  it.each([
    ['payload.txt', 'image/png'],
    ['payload.png', 'text/plain'],
  ] as const)(
    'fails closed when MIME and extension disagree between known image and text classes: %s / %s',
    (fileName, mimeType) => {
      const png = bytes(137, 80, 78, 71, 13, 10, 26, 10)
      expect(classifyContent(metadata(fileName, mimeType), png, true)).toBe('suspicious')
    },
  )

  it.each([
    ['image.png', 'image/png', bytes(137, 80, 78, 71)],
    ['photo.jpg', 'image/jpeg', bytes(255, 216)],
    ['old.gif', 'image/gif', utf8('GIF87')],
    ['asset.webp', 'image/webp', utf8('RIFF')],
  ] as const)('rejects a truncated image signature for %s', (fileName, mimeType, leadingBytes) => {
    expect(classifyContent(metadata(fileName, mimeType), leadingBytes, true)).toBe('suspicious')
  })

  it.each([
    ['vector.svg', '', utf8('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['vector.txt', 'image/svg+xml', utf8('not-an-svg')],
    ['vector.png', 'image/png', utf8('  <svg></svg>')],
  ] as const)('keeps SVG content, MIME, or extension unavailable for %s', (fileName, mimeType, leadingBytes) => {
    expect(classifyContent(metadata(fileName, mimeType), leadingBytes, true)).toBe('unavailable')
  })

  it.each([
    ['note.txt', '', 'plain text'],
    ['README.MD', '', '# title'],
    ['archive.tar.markdown', '', '# title'],
    ['app.ts', '', 'export const x = 1'],
    ['app.tsx', '', 'export const x = <div />'],
    ['app.js', '', 'export const x = 1'],
    ['app.jsx', '', 'export const x = <div />'],
    ['data.json', '', '{"ok":true}'],
    ['style.css', '', 'body {}'],
    ['page.html', '', '<p>safe inert text</p>'],
    ['script.py', '', 'print("ok")'],
    ['script.ps1', '', 'Write-Output ok'],
    ['script.sh', '', 'echo ok'],
    ['data.yaml', '', 'ok: true'],
    ['data.yml', '', 'ok: true'],
    ['download', 'text/plain; charset=utf-8', 'plain text'],
  ] as const)('classifies UTF-8 text candidate %s', (fileName, mimeType, content) => {
    expect(classifyContent(metadata(fileName, mimeType), utf8(content), true)).toBe('text')
  })

  it('rejects NUL-bearing or fatally invalid UTF-8 text candidates', () => {
    expect(classifyContent(metadata('note.txt', 'text/plain'), bytes(65, 0, 66), true)).toBe('suspicious')
    expect(classifyContent(metadata('note.txt', 'text/plain'), bytes(0xc3, 0x28), true)).toBe('suspicious')
  })

  it('accepts a valid UTF-8 sequence cut only by the end of an incomplete prefix sample', () => {
    const completeBytes = utf8(`${'a'.repeat(511)}中`)

    expect(classifyContent(metadata('note.txt', 'text/plain'), completeBytes.slice(0, 512), false))
      .toBe('text')
  })

  it('rejects an incomplete UTF-8 sequence when the sample is the complete file', () => {
    expect(classifyContent(metadata('note.txt', 'text/plain'), bytes(0xc3), true))
      .toBe('suspicious')
  })

  it('rejects invalid UTF-8 before the end of an incomplete prefix sample', () => {
    expect(classifyContent(metadata('note.txt', 'text/plain'), bytes(0xc3, 0x28, 0x61), false))
      .toBe('suspicious')
  })

  it('leaves unknown formats unavailable', () => {
    const result: ContentClass = classifyContent(
      metadata('archive.xyz', 'application/octet-stream'),
      bytes(1, 2, 3),
      true,
    )

    expect(result).toBe('unavailable')
  })
})
