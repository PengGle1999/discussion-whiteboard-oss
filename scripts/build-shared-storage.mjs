import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
const root = fileURLToPath(new URL('../', import.meta.url))
await mkdir(new URL('../.runtime/shared-build/', import.meta.url), { recursive: true })
const bundle = await rolldown({ cwd: root, input: 'services/shared/sharedHttp.mjs', platform: 'node', external: id => id.startsWith('node:') })
try { await bundle.write({ file: fileURLToPath(new URL('../.runtime/shared-build/sharedHttp.mjs', import.meta.url)), format: 'es' }) }
finally { await bundle.close() }
