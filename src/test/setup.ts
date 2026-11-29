import '@testing-library/jest-dom/vitest'

// jsdom intentionally omits Canvas. Excalidraw checks the 2D context while its
// real SVG exporter is imported, and the renderer uses drawImage after SVG
// generation. Keep this test shim to the small surface those browser paths use.
if (typeof HTMLCanvasElement !== 'undefined') {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({
      filter: 'none',
      drawImage: () => undefined,
      measureText: (text: string) => ({
        width: text.length * 10,
        actualBoundingBoxAscent: 10,
        actualBoundingBoxDescent: 2,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: text.length * 10,
      }),
    }),
  })
}

if (typeof FontFace === 'undefined') {
  class TestFontFace {
    readonly family: string
    readonly style: string
    readonly weight: string
    readonly unicodeRange: string
    status = 'unloaded'
    constructor(family: string, _source: string, descriptors: FontFaceDescriptors = {}) {
      this.family = family
      this.style = descriptors.style ?? 'normal'
      this.weight = descriptors.weight ?? 'normal'
      this.unicodeRange = descriptors.unicodeRange ?? 'U+0-10FFFF'
    }
    async load() { this.status = 'loaded'; return this }
  }
  Object.defineProperty(globalThis, 'FontFace', { configurable: true, value: TestFontFace })
}

if (typeof document !== 'undefined' && !document.fonts) {
  const fonts = Object.assign(new EventTarget(), {
    add: () => fonts,
    has: () => false,
    check: () => true,
    load: async () => [],
  })
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
}
