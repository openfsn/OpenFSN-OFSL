import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { repoRoot } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { assertWasmArtifactFreshness } from '../../scripts/wasm/wasm-artifact-freshness.mjs';
import { foundationVector } from './foundation-vectors.mjs';
import { createDeadline, runFoundationVectors } from './core/native-conformance-runner.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const adapter = option('adapter');
const id = option('id');
if (!adapter || !id) throw new Error('Foundation runtime matrix 必须显式提供 --adapter 与 --id');
const vector = foundationVector(id);
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });

if (adapter === 'cpp') runCppVector();
else if (adapter === 'wasm') await runWasmVector();
else throw new Error(`unsupported Foundation runtime adapter: ${adapter}`);

function runCppVector() {
  runFoundationVectors(repoRoot, [vector], createDeadline(5 * 60 * 1000), { generatedRoot: outputLayout.paths.generated });
}

async function runWasmVector() {
  assertWasmArtifactFreshness('foundation', repoRoot, { generatedRoot: outputLayout.paths.generated });
  const createFoundationModule = (await import(pathToFileURL(resolve(outputLayout.paths.generated, 'wasm/foundation/foundation.js')).href)).default;
  const wasm = await createFoundationModule();
  const readCString = (pointer) => {
    let end = pointer;
    while (wasm.HEAPU8[end] !== 0) end += 1;
    return new TextDecoder().decode(wasm.HEAPU8.subarray(pointer, end));
  };
  switch (vector.operation) {
    case 'alloc': {
      const pointer = wasm._ofsn_alloc(BigInt(vector.size));
      assert.equal(pointer === 0, vector.expect.null);
      wasm._ofsn_free(pointer);
      break;
    }
    case 'free':
      wasm._ofsn_free(0);
      break;
    case 'status':
      assert.equal(readCString(wasm._ofsn_status_name_get(vector.status)), vector.expect.name);
      assert.equal(readCString(wasm._ofsn_status_message_get(vector.status)), vector.expect.message);
      break;
    case 'random': {
      const pointer = vector.length === 0 ? 0 : wasm._ofsn_alloc(BigInt(vector.length));
      assert.equal(wasm._ofsn_random_fill(pointer, BigInt(vector.length)), 0);
      if (vector.length > 0) assert.equal(wasm.HEAPU8.slice(pointer, pointer + vector.length).length, vector.expect.length);
      wasm._ofsn_free(pointer);
      break;
    }
    case 'abiVersion': {
      const pointer = wasm._ofsn_alloc(8n);
      assert.equal(wasm._ofsn_version_get(pointer), 0);
      assert.equal(new DataView(wasm.HEAPU8.buffer).getBigUint64(pointer, true), BigInt(vector.expect.version));
      wasm._ofsn_free(pointer);
      break;
    }
    case 'capabilityVersion': {
      const pointer = wasm._ofsn_alloc(12n);
      const status = wasm._ofsn_capability_query(vector.capability, pointer, pointer + 8);
      if (Object.hasOwn(vector.expect, 'status')) {
        assert.equal(status, vector.expect.status);
        assert.equal(readCString(wasm._ofsn_status_name_get(status)), vector.expect.name);
        assert.equal(readCString(wasm._ofsn_status_message_get(status)), vector.expect.message);
      }
      else {
        assert.equal(status, 0);
        const view = new DataView(wasm.HEAPU8.buffer);
        assert.equal(view.getBigUint64(pointer, true), BigInt(vector.expect.version));
        assert.equal(view.getInt32(pointer + 8, true) !== 0, vector.expect.supported);
      }
      wasm._ofsn_free(pointer);
      break;
    }
    default:
      throw new Error(`unsupported Foundation operation: ${vector.operation}`);
  }
  for (const privateRuntimeSymbol of ['_malloc', '_free']) {
    assert.equal(typeof wasm[privateRuntimeSymbol], 'undefined',
      `v2 Foundation 不得暴露 Emscripten 私有运行时符号：${privateRuntimeSymbol}`);
  }
  if (vector.operation === 'capabilityVersion' && vector.expect.status < 0) {
    console.log(`OFSTD_RECEIPT id=foundation-vector:${id} path=runtime-wasm outcome=specified-negative status=${vector.expect.status} caseId=foundation-vector:${id} errorCode=${vector.expect.status} errorName=${vector.expect.name} errorMessage=${vector.expect.message} errorModule=${vector.expect.module} ok=1`);
  }
}

function option(name) {
  return process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
}
