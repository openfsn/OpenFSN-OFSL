import assert from 'node:assert/strict';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { loadIdl } from '../../scripts/generator/lib/load-idl.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { compareWasmExportSurface } from '../../tests/ofstd/release/check-reproducible-build.mjs';

function renderFoundationExports() {
  const failures = [];
  const idl = loadIdl('ofsl/idl/foundation/foundation.json', failures);
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'foundation',
    sdkSurface: 'Foundation',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    coreBinding: 'generated_core_anchor',
  }, failures);
  const rendered = renderTemplate(
    'generator/templates/foundation/wasm-exports.cmake.ejs',
    context,
    failures,
  );
  assert.deepEqual(failures, []);
  return rendered;
}

test('foundation WASM exports 只包含受管 OFSN runtime free，不暴露 libc free', () => {
  const exports = renderFoundationExports();
  assert.match(exports, /"_ofsn_free"/);
  assert.doesNotMatch(exports, /"_free"/);
});

test('真实 ofsn_* 缺失或多余必须继续 NO-GO', () => {
  const missing = compareWasmExportSurface(
    'foundation',
    ['ofsn_alloc', 'ofsn_free', 'free'],
    ['ofsn_alloc', 'free'],
  );
  const extra = compareWasmExportSurface(
    'foundation',
    ['ofsn_alloc', 'ofsn_free', 'free'],
    ['ofsn_alloc', 'ofsn_free', 'ofsn_unregistered', 'free'],
  );
  assert.equal(missing.status, 'NO-GO');
  assert.deepEqual(missing.declaredOnly, ['ofsn_free']);
  assert.equal(extra.status, 'NO-GO');
  assert.deepEqual(extra.actualOnly, ['ofsn_unregistered']);
});
