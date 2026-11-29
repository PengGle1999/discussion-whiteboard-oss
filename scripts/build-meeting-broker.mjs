import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const input = resolve(projectRoot, 'services/meeting/mcpServer.mjs')
const output = resolve(projectRoot, '.runtime/meeting-build/mcpServer.bundle.mjs')
await mkdir(resolve(projectRoot, '.runtime/meeting-build'), { recursive: true })
const bundle = await rolldown({
  cwd: projectRoot,
  input,
  platform: 'node',
  external(id) {
    return id === '@modelcontextprotocol/sdk' || id.startsWith('@modelcontextprotocol/sdk/') || id.startsWith('node:')
  },
})
try {
  await bundle.write({ file: output, format: 'es', sourcemap: false })
} finally {
  await bundle.close()
}
const generated = await readFile(output, 'utf8')
if (!generated.includes('@modelcontextprotocol/sdk/') || /from\s+["'][^"']*meetingReadTypes\.ts/u.test(generated)) {
  throw new Error('meeting-broker-bundle-contract-failed')
}
const inputs = [
  'services/meeting/mcpServer.mjs', 'services/meeting/launchPolicy.mjs',
  'services/meeting/browserChannel.mjs', 'services/meeting/requestRouter.mjs',
  'services/meeting/sessionRegistry.mjs', 'services/meeting/profileProof.mjs',
  'services/meeting/consentRelay.mjs', 'services/meeting/codexConsentRelay.mjs',
  'services/meeting/notificationBudget.mjs',
  'src/meeting/meetingReadTypes.ts',
  'src/meeting/meetingTools.ts', 'src/meeting/meetingAddTypes.ts', 'src/meeting/meetingModifyTypes.ts',
]
const provenance = []
for (const path of inputs) {
  const bytes = await readFile(resolve(projectRoot, path))
  provenance.push(`${createHash('sha256').update(bytes).digest('hex')}  ${path}`)
}
provenance.push('sdkExternal=true')
await writeFile(`${output}.sha256-input.txt`, `${provenance.join('\n')}\n`, 'utf8')
