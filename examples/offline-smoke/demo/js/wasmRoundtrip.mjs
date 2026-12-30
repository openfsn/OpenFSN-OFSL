import assert from 'node:assert/strict';
import { configureOfslRuntime } from '@openfsn/ofsl-runtime';
import { SecureRandom } from '@openfsn/ofstd';
import createFoundationModule from '@openfsn/ofstd/wasm';
import { Type } from '@openfsn/ofsl-numeric/NumericTypes';

configureOfslRuntime({
  moduleUrls: { foundation: import.meta.resolve('@openfsn/ofstd/wasm') },
  moduleFactories: { foundation: createFoundationModule },
});
const output = new Uint8Array(16);
await SecureRandom.fill(output);
assert(output.some((byte) => byte !== 0));

const activeUnits = [
  ['@openfsn/ofsl-numeric', 'Numeric'],
  ['@openfsn/ofsl-math', 'Math'],
  ['@openfsn/ofsl-binary', 'Binary'],
  ['@openfsn/ofsl-memory', 'Memory'],
  ['@openfsn/ofsl-collections', 'Collections'],
  ['@openfsn/ofsl-time', 'Time'],
  ['@openfsn/ofsl-deterministic_random', 'DeterministicRandom'],
  ['@openfsn/ofsl-atomic', 'Atomic'],
  ['@openfsn/ofsl-synchronization', 'Synchronization'],
  ['@openfsn/ofsl-execution', 'Execution'],
];

for (const [packageName, surface] of activeUnits) {
  const module = await import(packageName);
  const Sdk = module[surface];
  assert.equal(typeof Sdk?.create, 'function', `${packageName} 缺少 active create`);
  const sdk = await Sdk.create();
  assert.equal(typeof sdk.destroy, 'function', `${packageName} 缺少 destroy`);
  await sdk.destroy();
}

const { Numeric } = await import('@openfsn/ofsl-numeric');
const numeric = await Numeric.create();
try {
  const result = await numeric.parse('42', Type.UINT32, 10);
  assert.equal(result.payload, 42n);
} finally {
  await numeric.destroy();
}

console.log(`[demo:wasm] PASS units=${activeUnits.length + 1} path=installed-tgz wasm=foundation+units`);
