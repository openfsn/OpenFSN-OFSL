import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { repoRoot } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { createGeneratedCSymbolRegistry } from '../../scripts/generator/lib/emit-context-v2-projection.mjs';
import { loadModulesRegistry } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

export function checkFoundationBinaryExportSurface({ generatedRoot = resolveOfslOutputLayout({
  sourceRoot: repoRoot,
  outputBaseRoot: repoRoot,
}).paths.generated } = {}) {
  const nativeSymbols = buildFoundationV2NativeSurface();
  const wasmPath = resolve(generatedRoot, 'wasm/foundation/foundation.wasm');
  const gluePath = resolve(generatedRoot, 'wasm/foundation/foundation.js');
  const wasm = new WebAssembly.Module(readFileSync(wasmPath));
  const binarySymbols = WebAssembly.Module.exports(wasm)
    .filter((entry) => entry.kind === 'function' && entry.name.startsWith('ofsn_'))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(binarySymbols, [...nativeSymbols].sort(),
    'Foundation WASM 二进制必须导出同一组裸 C symbol');

  const glue = readFileSync(gluePath, 'utf8');
  for (const symbol of nativeSymbols) {
    assert.match(glue,
      new RegExp(`Module\\['_${escapeRegExp(symbol)}'\\]\\s*=\\s*createExportWrapper\\('${escapeRegExp(symbol)}'`),
      `Module lookup 必须把 ${symbol} 机械映射为 _${symbol}`);
  }
  assert.doesNotMatch(glue, /Module\['_free'\]\s*=/,
    'v2 Foundation Module 不得暴露 Emscripten private free');
  return { symbols: nativeSymbols.length, wasmPath, gluePath };
}

function buildFoundationV2NativeSurface() {
  const registry = loadModulesRegistry();
  const profile = registry.modules.foundation;
  const failures = [];
  const generatedCSymbols = createGeneratedCSymbolRegistry();
  try {
    const context = buildEmitContext({
      idl: JSON.parse(readFileSync(resolve(repoRoot, profile.idl), 'utf8')),
      requestedModuleName: 'foundation',
      sdkSurface: profile.sdkSurface,
      sdkTargetIds: profile.sdkTargets,
      coreBinding: profile.coreBinding ?? 'method_value',
      generatedCSymbols,
    }, failures);
    assert.ok(context, 'foundation emit context 缺失');
    assert.deepEqual(failures, [], 'foundation native export surface 非法');
    return context.nativeExportSurface.foundationSymbols;
  } finally {
    generatedCSymbols.clear();
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

if (process.argv[1]?.endsWith('checkFoundationBinaryExportSurface.mjs')) {
  console.log(JSON.stringify(checkFoundationBinaryExportSurface()));
}
