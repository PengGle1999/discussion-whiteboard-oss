import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// An explicit alternate root lets maintainers compare installed candidates
// without replacing the working installation. These checks do not write files.
const root = process.env.WHITEBOARD_DEPENDENCY_ROOT
  ? resolve(process.env.WHITEBOARD_DEPENDENCY_ROOT)
  : fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(resolve(root, 'package.json'))
const excelRequire = createRequire(require.resolve('exceljs'))

test('ExcelJS UUID dependency rejects an undersized destination buffer', () => {
  const uuid = excelRequire('uuid')
  assert.throws(() => uuid.v5('synthetic-test', uuid.v5.DNS, new Uint8Array(1)), RangeError)
  assert.match(uuid.v4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('ExcelJS round-trips a workbook with UUID-backed extended formatting', async () => {
  const ExcelJS = require('exceljs')
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Synthetic')
  sheet.getCell('A1').value = 42
  sheet.addConditionalFormatting({
    ref: 'A1:A3',
    rules: [{ type: 'dataBar', minLength: 0, maxLength: 100,
      cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF336699' },
      negativeBarColorSameAsPositive: false }],
  })
  const buffer = await book.xlsx.writeBuffer()
  const restored = new ExcelJS.Workbook()
  await restored.xlsx.load(buffer)
  assert.equal(restored.getWorksheet('Synthetic').getCell('A1').value, 42)
  assert.ok(restored.getWorksheet('Synthetic').conditionalFormattings.length > 0)
})

test('KaTeX renders mathematics and refuses an untrusted link', () => {
  const mermaidRequire = createRequire(require.resolve('mermaid'))
  const katex = mermaidRequire('katex')
  assert.match(katex.renderToString('x^2 + \\frac{1}{2}'), /katex/)
  assert.doesNotMatch(katex.renderToString('\\href{javascript:alert(1)}{test}', {
    trust: false, throwOnError: false, strict: 'ignore',
  }), /href\s*=\s*["']javascript:/i)
})
