import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export function validateReleaseMetadata(pkg,lock,notes,tag) {
  if(!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(pkg.version))throw Error('Invalid stable version')
  if(tag!==`v${pkg.version}`)throw Error('Tag must match package version')
  if(lock.version!==pkg.version||lock.packages?.['']?.version!==pkg.version)throw Error('Lockfile version mismatch')
  const headings=notes.split(/\r?\n/).map(line=>line.trim())
  if(!headings.includes(`## ${tag}`)||!headings.includes('## Update instructions')||!headings.includes('## 更新方式'))throw Error('Missing bilingual release notes/update instructions')
}
export async function checkReleaseTree(root,tag) {
  const json=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'))
  validateReleaseMetadata(await json('package.json'),await json('package-lock.json'),await readFile(resolve(root,'docs/releases.md'),'utf8'),tag)
  const manifest=await json('PUBLIC-SNAPSHOT.json')
  const paths=new Set()
  for(const entry of manifest.files) {
    if(typeof entry.path!=='string'||entry.path.includes('..')||entry.path.includes('\\')||entry.path.startsWith('/')||entry.path.includes(':')||paths.has(entry.path))throw Error('Invalid manifest path')
    paths.add(entry.path)
    const bytes=await readFile(resolve(root,entry.path))
    if(bytes.length!==entry.bytes||createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error(`Manifest mismatch: ${entry.path}`)
  }
  return paths.size
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  checkReleaseTree(process.cwd(),process.argv[2]).then(count=>console.log(`Release metadata and ${count} source hashes verified. Tests, clean Git status, privacy review and approval are separate gates.`)).catch(error=>{console.error(error.message);process.exitCode=1})
}
