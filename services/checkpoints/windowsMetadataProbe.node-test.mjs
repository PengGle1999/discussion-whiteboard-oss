import { projectRoot } from './test-support/projectPaths.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createWindowsProbe } from './windowsMetadataProbe.mjs'
import { localRoot } from './guardedFiles.mjs'

const powershellExe = process.env.DISCUSSION_WHITEBOARD_POWERSHELL_EXE

test('probe reads only fixed local metadata and closes', async () => {
  const probe = createWindowsProbe({ powershellExe })
  const root = projectRoot
  try {
    assert.equal(await probe.inspect(root, root), 'directory')
    assert.equal(await probe.inspect(root, root + '\\package.json'), 'file')
    assert.equal(await probe.inspect(root, root + '\\nonexistent-disk-probe-target'), 'missing')
  } finally { await probe.close() }
})
test('probe rejects sibling root without following it', async () => {
  const probe = createWindowsProbe({ powershellExe })
  try {
    await assert.rejects(probe.inspect(projectRoot, projectRoot + '-other\\secret'), /checkpoint-path-unsafe/)
  } finally { await probe.close() }
})
test('root spellings cannot become device, ADS, UNC or aliases', () => {
  for (const value of ['E:\\', 'E:relative', '\\\\host\\share', '\\\\?\\E:\\project',
    'E:\\project\\..\\outside', 'E:\\project\\test.', 'E:\\project\\test ',
    'E:\\project\\COM1.txt', 'E:\\project\\x:stream', 'E:\\PROGRA~1\\x', 'E:/project/test']) {
    assert.throws(() => localRoot(value), /checkpoint-path-unsafe/)
  }
  assert.equal(localRoot('E:\\project\\討論 白板'), 'E:\\project\\討論 白板')
})
