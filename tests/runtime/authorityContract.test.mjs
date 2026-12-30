// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAuthorityContractSuite } from './native/authorityContractRunner.mjs';

for (const target of ['native', 'wasm']) {
  test(`RFC0031 Runtime ${target}真实共享向量`, () => {
    const result = runAuthorityContractSuite(target).authority;
    assert.equal(result.compile.status, 0, `编译失败\n${result.compile.stderr}\n${result.compile.stdout}`);
    assert.ok(result.run, '编译完成后必须运行真实产物');
    assert.equal(result.run.status, 0, `行为断言失败\n${result.run.stderr}\n${result.run.stdout}`);
    const report = JSON.parse(result.run.stdout.trim());
    assert.equal(report.vector, 'rfc0031-authority-v1');
    assert.deepEqual(report.shared, ['production-bind', 'token32-output', 'owner-context-aba', 'uri-scope',
      'resource-reservation-cleanup', 'resource-atomic-commit', 'operation-fence-expiry-abort']);
    assert.deepEqual(report.native, target === 'native'
      ? ['revoke-first', 'commit-first', 'shutdown-wait-cleanup', 'resource-shutdown-fence'] : []);
  });
}
