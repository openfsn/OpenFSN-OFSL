import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));

test('Language RFC-0024 DSL 编译为唯一 canonical v2 surface', () => {
  const tempRoot = mkdtempSync(join(repoRoot, 'temp', 'language-rfc0024-source-'));
  try {
    writeFileSync(join(tempRoot, 'README.md'), '本目录由 Language RFC-0024 源契约测试创建，编译输出仅用于临时验证。\n', 'utf8');
    const result = spawnSync(process.execPath, [
      'scripts/compiler/compile-dsl.mjs',
      'ofsl/dsl/modules/language/language.ofsl.ts',
      '--profile', 'v2',
      '--out-dir', tempRoot,
    ], { cwd: repoRoot, encoding: 'utf8', shell: false, timeout: 30_000, maxBuffer: 1024 * 1024 });
    assert.equal(result.status, 0, [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'));

    const idl = JSON.parse(readFileSync(join(tempRoot, 'ofsl/idl/language/language.json'), 'utf8'));
    const functions = idl.services.Language.functions;
    assert.deepEqual(idl.errors.values, [
      { name: 'KEY_NOT_FOUND', value: 1 },
      { name: 'INVALID_DATA', value: 2 },
      { name: 'INVALID_OPTIONS', value: 3 },
      { name: 'LIMIT_EXCEEDED', value: 4 },
      { name: 'CALLBACK_PROTOCOL_ERROR', value: 5 },
    ], 'Language v2.0 错误名称与正值必须保持闭集，排除 v2.1 错误');
    assert.deepEqual(Object.keys(functions).sort(), ['configure', 'create', 'destroy', 'trans']);
    assert.deepEqual(Object.values(functions).map((fn) => fn.cSymbol).sort(), [
      'ofsn_language_configure',
      'ofsn_language_create',
      'ofsn_language_destroy',
      'ofsn_language_trans',
    ]);
    for (const fn of Object.values(functions)) {
      assert.deepEqual(fn.attributes.requires.all, [], `${fn.cSymbol} 不得接收 context 权限`);
      assert.equal(fn.publicOwner, 'language.Language');
      if (fn.publicMethod === 'dispose') {
        assert.equal(fn.publicSubject, 'language');
        assert.equal(fn.publicVerb, 'destroy');
      } else {
        assert.equal(fn.publicSubject, 'language');
      }
    }
    assert.equal(functions.trans.attributes.async, true);
    assert.equal(functions.trans.attributes.deferred, true);
    assert.equal(functions.trans.publicMethod, 'trans');
    assert.equal(functions.trans.asyncPublicMethod, 'transAsync');
    assert.deepEqual([...functions.configure.errors].sort(), [
      'INVALID_DATA', 'INVALID_OPTIONS', 'LIMIT_EXCEEDED',
    ]);
    assert.deepEqual([...functions.trans.errors].sort(), [
      'CALLBACK_PROTOCOL_ERROR', 'INVALID_DATA', 'INVALID_OPTIONS', 'KEY_NOT_FOUND', 'LIMIT_EXCEEDED',
    ]);
    assert.equal(idl.types.LanguageRef.kind, 'resource');
    assert.deepEqual(idl.types.LanguageRef.lifecycle, { create: 'create', destroy: 'destroy' });
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
