import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { writePackageApiCatalog } from '../../scripts/sdk/package-api-catalog.mjs';
import { createFixtureRoot, removeFixtureRoot, repoRoot } from '../config/testSupport.mjs';

const identity = { name: '@openfsn/ownership-fixture', version: '1.0.0' };
const apiPath = 'docs/api/base.api.json';
const context = { moduleName: 'fixture', publicOwnerModels: [] };
const bindings = [{
  id: 'ts', language: 'typescript', format: 'declarations',
  entry: 'types/index.d.ts', moduleName: 'fixture',
}];

function createPackage(contextHandle) {
  const root = createFixtureRoot('api-ownership-');
  contextHandle.after(() => removeFixtureRoot(root));
  mkdirSync(join(root, 'types'), { recursive: true });
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({
    name: identity.name,
    version: identity.version,
    type: 'module',
    exports: { '.': { types: './types/index.d.ts' } },
    files: ['docs/api', 'types'],
  })}\n`, 'utf8');
  writeFileSync(join(root, 'types/index.d.ts'), 'export {};\n', 'utf8');
  return root;
}

function produce(packageRoot, overrides = {}) {
  return writePackageApiCatalog({
    packageRoot,
    surfaceKind: 'package',
    packageIdentity: identity,
    emitContext: context,
    bindings,
    apiPath,
    ...overrides,
  });
}

test('API producer 同字节重复调用保全 catalog、fragment 和归属 manifest 的字节及修改时间', (testContext) => {
  const packageRoot = createPackage(testContext);
  const metadata = JSON.parse(readFileSync(join(repoRoot, 'ofsl/registry/modules.json'), 'utf8')).modules.crypto_primitives;
  const failures = [];
  const emitContext = buildEmitContext({
    idl: JSON.parse(readFileSync(join(repoRoot, metadata.idl), 'utf8')),
    requestedModuleName: 'crypto_primitives', sdkSurface: metadata.sdkSurface,
    sdkTargetIds: metadata.sdkTargets, coreBinding: metadata.coreBinding,
  }, failures);
  assert.deepEqual(failures, []);
  const entry = 'types/Catalog.h';
  const declarations = emitContext.publicOwnerModels.flatMap((owner) => owner.functions.map((fn) => fn.cSymbol));
  writeFileSync(join(packageRoot, entry), `${declarations.map((name) => `void ${name}(void);`).join('\n')}\n`, 'utf8');
  const overrides = { emitContext, bindings: Array.from({ length: 4 }, (_, index) => ({
    id: `c:${index}`, language: 'c', format: 'header', entry, declaration: entry,
  })) };
  const first = produce(packageRoot, overrides);
  assert.ok(first.catalog.includes.length > 0, '真实 crypto 公开符号必须生成 fragment');
  const paths = [apiPath, ...first.catalog.includes.map(({ file }) => `docs/api/${file}`),
    'docs/api/.base.api.generated.json'].map((path) => join(packageRoot, path));
  for (const path of paths) utimesSync(path, new Date('2000-01-01T00:00:00Z'), new Date('2000-01-01T00:00:00Z'));
  const snapshot = () => paths.map((path) => ({ bytes: readFileSync(path), mtime: statSync(path, { bigint: true }).mtimeNs }));
  const before = snapshot();

  assert.deepEqual(produce(packageRoot, overrides), first);
  assert.deepEqual(snapshot(), before);
});

test('API producer 拒绝接管缺少归属 manifest 的合法 catalog 和 fragment', (testContext) => {
  const packageRoot = createPackage(testContext);
  const generated = produce(packageRoot);
  const rootPath = join(packageRoot, apiPath);
  const fragmentPath = join(packageRoot, 'docs/api/fragments/part-0001.api.json');
  const manifestPath = join(packageRoot, 'docs/api/.base.api.generated.json');
  writeFileSync(rootPath, `${JSON.stringify({
    ...generated.catalog,
    includes: [{ category: 'user-0001', file: 'fragments/part-0001.api.json' }],
  }, null, 2)}\n`, 'utf8');
  mkdirSync(join(fragmentPath, '..'), { recursive: true });
  writeFileSync(fragmentPath, '{"schemaVersion":2,"symbols":[]}\n', 'utf8');
  rmSync(manifestPath, { force: true });
  const rootBefore = readFileSync(rootPath);
  const fragmentBefore = readFileSync(fragmentPath);

  assert.throws(() => produce(packageRoot));
  assert.deepEqual(readFileSync(rootPath), rootBefore);
  assert.deepEqual(readFileSync(fragmentPath), fragmentBefore);
});

test('API producer 校验已受管 catalog 的原始文件摘要后才允许重建', (testContext) => {
  const packageRoot = createPackage(testContext);
  produce(packageRoot);
  const rootPath = join(packageRoot, apiPath);
  const changedBytes = Buffer.concat([readFileSync(rootPath), Buffer.from('\n')]);
  writeFileSync(rootPath, changedBytes);

  assert.throws(() => produce(packageRoot));
  assert.deepEqual(readFileSync(rootPath), changedBytes);
});
