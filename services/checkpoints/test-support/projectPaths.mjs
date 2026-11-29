import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const projectRoot = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)))
const allowed = new Set(['b2-disk-chain-tests', 'b2-sqlite-gate-tests', 'b3-a-identity-tests', 'b4-registry-tests'])

export function fixtureRoot(name) {
  if (!allowed.has(name)) throw new Error('unknown-isolated-fixture')
  return path.join(projectRoot, 'tmp', name)
}
