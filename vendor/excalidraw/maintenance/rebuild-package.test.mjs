import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const driver = fileURLToPath(new URL('./rebuild-package.mjs', import.meta.url));
test('rejects an unverified checkout before creating output or loading build tools', () => {
 const source = mkdtempSync(join(tmpdir(), 'whiteboard-build-source-'));
 const output = source + '-output';
 const result = spawnSync(process.execPath, ['--max-old-space-size=2048',driver,source,output,'production',source], {encoding:'utf8'});
 assert.notEqual(result.status,0);
 assert.match(result.stderr,/Source verification failed/);
 assert.equal(existsSync(output),false);
});
test('rejects output nested in source', () => {
 const source = mkdtempSync(join(tmpdir(), 'whiteboard-build-source-'));
 const output = join(source,'output');
 const result = spawnSync(process.execPath, ['--max-old-space-size=2048',driver,source,output,'production',source], {encoding:'utf8'});
 assert.notEqual(result.status,0);
 assert.match(result.stderr,/Output must be outside source/);
 assert.equal(existsSync(output),false);
});
