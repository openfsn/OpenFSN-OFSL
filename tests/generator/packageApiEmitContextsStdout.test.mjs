import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runNodeCommand } from '../ofstd/native/conformance-corpus.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const probeChild = process.argv.includes('--probe-child');

if (probeChild) {
  const { preparePackageApiEmitContexts } = await import('../../scripts/generator/generate-from-idl.mjs');
  const outputRoot = resolve(repoRoot, 'temp', `package-api-contexts-${process.pid}`);
  const contexts = preparePackageApiEmitContexts(['numeric'], {
    outputRoot,
    generatedRoot: resolve(outputRoot, 'generated'),
  });
  if (contexts.length !== 1 || contexts[0].moduleName !== 'numeric') process.exitCode = 2;
} else {
  test('Package API 发射上下文库调用不产生 stdout 和 stderr 诊断输出', () => {
    const output = runNodeCommand([fileURLToPath(import.meta.url), '--probe-child'], {
      deadline: Date.now() + 30_000,
      label: 'Package API 发射上下文诊断输出探针',
    });

    assert.equal(output, '');
  });
}
