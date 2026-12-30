import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { normalizeWasmGlueFile } from '../../scripts/wasm/normalize-wasm-text.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

test('WASM glue 规范化将 CRLF 转为 LF 并保持幂等，二进制拒绝处理', () => {
  const fixtureRoot = mkRepoTempDir(repoRoot, ['tests', 'wasm-normalization'], 'generic');
  try {
    const gluePath = resolve(fixtureRoot, 'generated.js');
    const binaryPath = resolve(fixtureRoot, 'generated.wasm');
    const invalidPath = resolve(fixtureRoot, 'invalid.js');
    const binary = Buffer.from([0x00, 0xff, 0x0a, 0x0d, 0x01]);
    writeFileSync(gluePath, Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(
        '// include: shell.js\r\n'
        + '// include: D:\\workspace\\temp\\slot\\ofsl-sqlite-opfs\\sqlite3-opfs-pre.js\r\n'
        + 'const value = 1;\r\n'
        + '// end include: /tmp/build/ofsl-sqlite-opfs/sqlite3-opfs-pre.js\r\n\r\n',
        'utf8',
      ),
    ]));
    writeFileSync(binaryPath, binary);

    const expectedGlue = Buffer.from(
      '// include: shell.js\n'
      + '// include: sqlite3-opfs-pre.js\n'
      + 'const value = 1;\n'
      + '// end include: sqlite3-opfs-pre.js\n',
      'utf8',
    );
    const first = normalizeWasmGlueFile(gluePath);
    assert.equal(first.changed, true);
    assert.deepEqual(readFileSync(gluePath), expectedGlue);
    assert.deepEqual(readFileSync(binaryPath), binary);

    const second = normalizeWasmGlueFile(gluePath);
    assert.equal(second.changed, false);
    assert.deepEqual(readFileSync(gluePath), expectedGlue);

    assert.throws(() => normalizeWasmGlueFile(binaryPath), /仅支持 JavaScript glue 文件/u);
    assert.deepEqual(readFileSync(binaryPath), binary);

    const invalidUtf8 = Buffer.from([0xc3, 0x28]);
    writeFileSync(invalidPath, invalidUtf8);
    assert.throws(() => normalizeWasmGlueFile(invalidPath), /不是有效 UTF-8/u);
    assert.deepEqual(readFileSync(invalidPath), invalidUtf8);
  } finally {
    cleanupRepoTempDir(repoRoot, fixtureRoot);
  }
});
