import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validateReleaseMetadata} from './release-check.mjs'
test('requires matching tag, lock and bilingual release notes',()=>{
  const pkg={version:'0.1.0'},lock={version:'0.1.0',packages:{'':{version:'0.1.0'}}},notes='## v0.1.0\n## Update instructions\n## 更新方式'
  assert.doesNotThrow(()=>validateReleaseMetadata(pkg,lock,notes,'v0.1.0'))
  assert.throws(()=>validateReleaseMetadata(pkg,lock,notes,'v0.2.0'))
  assert.throws(()=>validateReleaseMetadata(pkg,{...lock,version:'0.0.1'},notes,'v0.1.0'))
  assert.throws(()=>validateReleaseMetadata(pkg,lock,'','v0.1.0'))
  assert.throws(()=>validateReleaseMetadata(pkg,lock,notes.replace('## v0.1.0','## v0.1.00'),'v0.1.0'))
})
