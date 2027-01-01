import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { resolveNodeBundledNpmCli } from '../../scripts/lib/node-bundled-npm.mjs';

import { baseConfig, createFixtureRoot, removeFixtureRoot, repoRoot, writePackageConfig } from './testSupport.mjs';

const packageRoot = resolve(repoRoot, 'packages/package-config');
const npmCli = resolveNodeBundledNpmCli();

test('npm pack 后的离线隔离消费者可导入公开 API 与 schema 子路径', (context) => {
  const sandbox = createFixtureRoot('pack-consumer-');
  context.after(() => removeFixtureRoot(sandbox));

  const packDirectory = join(sandbox, 'pack');
  const consumerRoot = join(sandbox, 'consumer');
  const sourceRoot = join(consumerRoot, 'source');
  const processOptions = {
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, npm_config_cache: join(sandbox, 'npm-cache') },
  };
  mkdirSync(packDirectory, { recursive: true });
  mkdirSync(sourceRoot, { recursive: true });
  writeFileSync(
    join(consumerRoot, 'package.json'),
    `${JSON.stringify({ name: 'isolated-config-consumer', version: '1.0.0', private: true }, null, 2)}\n`,
    'utf8',
  );
  writePackageConfig(sourceRoot, baseConfig({
    extensions: {
      'openfsn.ofsl': { schemaVersion: 1, required: true, options: { profile: 'test-only' } },
    },
  }));
  mkdirSync(join(sourceRoot, 'docs', 'api'), { recursive: true });
  mkdirSync(join(sourceRoot, 'types'), { recursive: true });
  writeFileSync(join(sourceRoot, 'package.json'), JSON.stringify({ name: '@openfsn/sample', version: '1.2.3' }), 'utf8');
  writeFileSync(join(sourceRoot, 'types', 'index.d.ts'), 'export declare function run(): void;\n', 'utf8');
  writeFileSync(join(sourceRoot, 'docs', 'api', 'base.api.json'), `${JSON.stringify({
    schemaVersion: 1,
    package: { name: '@openfsn/sample', version: '1.2.3' },
    bindings: [{ id: 'ts', language: 'typescript', format: 'declarations', entry: 'types/index.d.ts' }],
    symbols: [{
      id: 'sample.run',
      kind: 'function',
      name: 'run',
      bindings: [{ id: 'ts', name: 'run', declaration: 'types/index.d.ts' }],
    }],
    includes: [],
  }, null, 2)}\n`, 'utf8');

  const packed = runTestProcess(process.execPath, [
    npmCli,
    'pack',
    '--pack-destination',
    packDirectory,
    '--json',
    '--silent',
  ], { ...processOptions, cwd: packageRoot });
  assert.equal(packed.status, 0, `npm pack 失败\n${packed.stdout}\n${packed.stderr}`);
  const archives = readdirSync(packDirectory).filter((name) => name.endsWith('.tgz'));
  assert.equal(archives.length, 1, 'npm pack 应只生成一个本地 tgz');
  const archivePath = join(packDirectory, archives[0]);

  const installed = runTestProcess(process.execPath, [
    npmCli,
    'install',
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--prefix',
    consumerRoot,
    archivePath,
  ], { ...processOptions, cwd: consumerRoot });
  assert.equal(installed.status, 0, `离线安装本地 tgz 失败\n${installed.stdout}\n${installed.stderr}`);

  const installedPackage = join(consumerRoot, 'node_modules', '@openfsn', 'package-config');
  const installedPackageInfo = lstatSync(installedPackage);
  assert.equal(installedPackageInfo.isSymbolicLink(), false, '消费者包不得指回 workspace/Junction');
  const installedRelative = relative(resolve(consumerRoot), resolve(installedPackage));
  assert.ok(
    installedRelative !== '..'
      && !installedRelative.startsWith(`..${sep}`)
      && !isAbsolute(installedRelative),
    '消费者安装目录必须位于隔离根下',
  );
  assert.equal(existsSync(join(installedPackage, 'schema/openfsn-package.v1.schema.json')), true);
  assert.equal(existsSync(join(installedPackage, 'schema/package-api.v1.schema.json')), true);
  assert.equal(existsSync(join(installedPackage, 'schema/package-api.v2.schema.json')), true);

  const smokePath = join(consumerRoot, 'smoke.mjs');
  writeFileSync(smokePath, `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  loadPackageConfig,
  resolvePackagePaths,
  validatePackageConfig,
} from '@openfsn/package-config';
import { loadPackageApi, validatePackageApi } from '@openfsn/package-config/api';

const sourceRoot = ${JSON.stringify(sourceRoot)};
const extensionValidators = { 'openfsn.ofsl': () => [] };
const loaded = loadPackageConfig({ sourceRoot, extensionValidators });
const validation = validatePackageConfig(loaded.config, { extensionValidators });
const paths = resolvePackagePaths(loaded.config, { sourceRoot });
const schemaPath = fileURLToPath(import.meta.resolve('@openfsn/package-config/schema'));
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
const apiSchemaPath = fileURLToPath(import.meta.resolve('@openfsn/package-config/api-schema'));
const apiSchema = JSON.parse(readFileSync(apiSchemaPath, 'utf8'));
const apiSchemaV1Path = fileURLToPath(import.meta.resolve('@openfsn/package-config/api-schema-v1'));
const apiSchemaV1 = JSON.parse(readFileSync(apiSchemaV1Path, 'utf8'));
const apiSchemaV2Path = fileURLToPath(import.meta.resolve('@openfsn/package-config/api-schema-v2'));
const apiSchemaV2 = JSON.parse(readFileSync(apiSchemaV2Path, 'utf8'));
const api = loadPackageApi({ packageRoot: sourceRoot });
const apiValidation = validatePackageApi(api.catalog, {
  packageMetadata: { name: '@openfsn/sample', version: '1.2.3' },
});
const v2Validation = validatePackageApi({
  ...api.catalog,
  schemaVersion: 2,
  symbols: [{
    ...api.catalog.symbols[0],
    cAbi: {
      cSymbol: 'ofsn_sample_run',
      contextParameterIndex: null,
      parameters: [],
      returns: { abiKind: 'void', cDecls: [] },
      asyncKind: 'sync',
    },
    permissions: { requires: { all: [] } },
  }],
}, {
  packageMetadata: { name: '@openfsn/sample', version: '1.2.3' },
});
assert.equal(loaded.config.version, '1.2.3');
assert.equal(validation.valid, true);
assert.equal(paths.mode, 'development');
assert.equal(schema.properties.schemaVersion.const, 1);
assert.equal(schemaPath.endsWith('openfsn-package.v1.schema.json'), true);
assert.equal(api.symbols[0].id, 'sample.run');
assert.equal(apiValidation.valid, true);
assert.equal(v2Validation.valid, true);
assert.equal(apiSchemaPath.endsWith('package-api.v2.schema.json'), true);
assert.equal(apiSchemaV1Path.endsWith('package-api.v1.schema.json'), true);
assert.equal(apiSchemaV2Path.endsWith('package-api.v2.schema.json'), true);
assert.equal(apiSchema.title, 'OpenFSN 包公开 API catalog v2');
assert.equal(apiSchemaV1.title, 'OpenFSN 包公开 API catalog v1');
assert.equal(apiSchemaV2.title, 'OpenFSN 包公开 API catalog v2');
`, 'utf8');

  const consumed = runTestProcess(process.execPath, [smokePath], {
    ...processOptions,
    cwd: consumerRoot,
  });
  assert.equal(consumed.status, 0, `隔离消费者 smoke 失败\n${consumed.stdout}\n${consumed.stderr}`);
});
