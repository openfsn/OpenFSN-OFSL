import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { validateJsonAgainstSchema } from '../../../scripts/lib/ofsl-contract-utils.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const readJson = (path) => JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));

test('Storage C++ matrix driver 使用共享 typed 协议和唯一 canonical C ABI', () => {
  const source = readFileSync(resolve(repoRoot, 'tests/storage/native/cpp_main.cpp'), 'utf8');

  assert.match(source, /tests\/framework\/native\/json_line_driver\.h/u);
  assert.match(source, /jsonline::parseRequest\(line\)/u);
  assert.match(source, /ContextHandle::fromRequest/u);
  assert.match(source, /ResourceStore/u);
  for (const symbol of [
    'ofsn_storage_create',
    'ofsn_storage_set',
    'ofsn_storage_get',
    'ofsn_storage_remove',
    'ofsn_storage_clear',
    'ofsn_storage_destroy',
  ]) {
    assert.ok(source.includes(symbol), `driver 必须调用 ${symbol}`);
  }
  for (const legacy of ['Storage::init', 'Storage::secureSet', 'Storage::secureGet', 'Storage::secureRemove', 'Storage::secureClear']) {
    assert.ok(!source.includes(legacy), `driver 不得保留 ${legacy}`);
  }
});

test('Storage matrix 使用持久子进程并仅覆盖 V2 resource 操作', () => {
  const manifest = readJson('tests/modules/storage/matrix.manifest.json');
  const smoke = readJson('tests/modules/storage/vectors/smoke.json');
  const permission = readJson('tests/modules/storage/vectors/permission.json');
  const manifestSchema = readJson('ofsl/schema/matrix-manifest.v1.schema.json');
  const vectorSchema = readJson('ofsl/schema/matrix-vector-suite.v1.schema.json');
  const vectors = [...smoke, ...permission];
  const methods = new Set();
  const allowed = new Set(['create', 'set', 'get', 'remove', 'clear', 'dispose']);

  assert.deepEqual(validateJsonAgainstSchema(manifest, manifestSchema), []);
  assert.deepEqual(validateJsonAgainstSchema(smoke, vectorSchema), []);
  assert.deepEqual(validateJsonAgainstSchema(permission, vectorSchema), []);
  assert.equal(manifest.sequential, true);
  for (const vector of vectors) {
    assert.ok(Array.isArray(vector.steps) && vector.steps.length > 0, `${vector.id} 必须是 resource sequence`);
    for (const step of vector.steps) {
      assert.ok(allowed.has(step.method), `${vector.id}/${step.id} 使用了非 canonical 操作 ${step.method}`);
      methods.add(step.method);
      assert.ok(step.input?.args, `${vector.id}/${step.id} 必须使用 typed args`);
    }
  }
  assert.deepEqual([...methods].sort(), [...allowed].sort());
});

test('Storage smoke sequence 按操作声明 context，dispose 不携带 context', () => {
  const [vector] = readJson('tests/modules/storage/vectors/smoke.json');
  const requiredScopes = {
    create: 'storage.init',
    set: 'storage.secure_set',
    get: 'storage.secure_get',
    remove: 'storage.secure_remove',
    clear: 'storage.secure_clear',
  };

  for (const step of vector.steps) {
    if (step.method === 'dispose') {
      assert.equal(Object.hasOwn(step, 'context'), false);
      continue;
    }
    assert.deepEqual(step.context?.permissions, [requiredScopes[step.method]]);
  }
});
