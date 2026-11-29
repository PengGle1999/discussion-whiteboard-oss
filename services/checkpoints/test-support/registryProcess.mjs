import { createProjectRegistry } from '../projectRegistry.mjs'

const [mode, root, expected, projectId, rootLocator, label] = process.argv.slice(2)
const registry = createProjectRegistry({ registryRoot: root })
try {
  if (mode === 'register') {
    const result = await registry.register({ expectedRevision: Number(expected), entry: {
      projectId, rootLocator, displayLabel: label,
      observedAt: '2026-09-13T00:00:00.000Z', lastKnown: null,
    } })
    process.stdout.write(`${JSON.stringify({ ok: true, revision: result.revision })}\n`)
  } else if (mode === 'hold') {
    await registry.withRevision(Number(expected), async () => {
      process.stdout.write('locked\n')
      await new Promise(resolve => process.stdin.once('data', resolve))
    })
    process.stdout.write('released\n')
  } else throw new Error('bad-mode')
} catch (error) {
  process.stdout.write(`${JSON.stringify({ ok: false, code: error?.message })}\n`)
  process.exitCode = 1
}
