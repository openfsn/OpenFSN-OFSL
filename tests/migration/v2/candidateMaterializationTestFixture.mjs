import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { sha256OfCanonicalJson } from '../../../scripts/release/lib/release-utils.mjs';
import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';
import {
  createOfslOutputLayoutEnvironment,
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslOutputLayout,
} from '../../../scripts/lib/ofsl-output-layout.mjs';
import {
  listActiveModuleNames,
  resolveModuleCoreBinding,
  resolveModuleSdkSurface,
  resolveModuleSdkTargetIds,
} from '../../../scripts/generator/load-sdk-targets.mjs';
import { materializeGenerationArtifactIndex, materializeGenerationObservations, readGenerationObservationCorpus } from '../../../scripts/generator/lib/generation-observation.mjs';
import { indexSourceObservations, sourceObservationForTarget } from './targetReadbackModel.mjs';
import { materializeTargetDecisionIndex, repoRoot } from './inventoryModel.mjs';
import { buildSourceTargetExpectation } from './sourceTargetExpectation.mjs';

const TARGET_DECISIONS_PATH = 'tests/migration/v2/target-decisions.json';
export const RESOURCE_RESULT_NULL_MUTATION_ROW_ID = 'atomic:method:Atomic.valueCreate';
export const ACTIVE_UNITS = Object.freeze([
  'app_shell', 'atomic', 'binary', 'collections', 'collections_concurrent', 'compression',
  'compression_xz_bzip2', 'config', 'crypto_asymmetric', 'crypto_gm', 'crypto_pqc',
  'crypto_primitives', 'crypto_stream', 'crypto_symmetric', 'crypto_x509', 'database', 'debug',
  'deterministic_random', 'execution', 'execution_channel', 'execution_timer', 'filesystem_acl',
  'filesystem_io', 'filesystem_lock', 'filesystem_meta', 'filesystem_watch', 'foundation',
  'hardware', 'id_snowflake', 'json', 'logger', 'math', 'memory_buffer', 'network_capability',
  'network_dns', 'network_http', 'network_quic', 'network_server', 'network_tcp', 'network_udp',
  'network_websocket', 'numeric', 'platform', 'process', 'regexp', 'secret_store', 'storage',
  'synchronization', 'text_codec', 'time', 'uri',
]);

let freshGeneratorSnapshot = null;

export function withCandidateMaterializationFixture(run, {
  activeUnits = ACTIVE_UNITS,
  mutationRowId = RESOURCE_RESULT_NULL_MUTATION_ROW_ID,
  acceptNullMutation = false,
} = {}) {
  assert.ok(Array.isArray(activeUnits) && activeUnits.length > 0, 'fixture 必须由调用方提供 active unit 集合');
  assert.equal(typeof mutationRowId, 'string', 'fixture 必须由调用方提供资源返回 mutation 行');
  const temporaryParent = resolve(repoRoot, 'temp', 'tests');
  mkdirSync(temporaryParent, { recursive: true });
  const root = mkdtempSync(resolve(temporaryParent, 'batch-f-resource-result-'));
  try {
    const targetIndex = JSON.parse(readFileSync(resolve(repoRoot, TARGET_DECISIONS_PATH), 'utf8'));
    const sourceExpectation = buildSourceTargetExpectation({ sourceRoot: repoRoot });
    const targetRows = sourceExpectation.rows;
    const generatorSnapshot = prepareFreshGeneratorInputs(root, sourceExpectation, activeUnits);
    const sourceObservations = readGenerationObservationCorpus({ root });
    const sourceObservationIndex = indexSourceObservations(sourceObservations.rows);
    const mutationTarget = targetRows.find((target) => target.rowId === mutationRowId);
    assert.ok(mutationTarget?.kind === 'method' && mutationTarget.resourceResult !== null,
      '固定测试行必须提供合法 required resourceResult');
    assert.notEqual(sourceObservationForTarget(mutationTarget, sourceObservationIndex).resourceResult, null,
      '固定测试行的源 observation 必须可确定性改为空值');
    let mutationCount = 0;
    const mutatedObservations = sourceObservations.index.modules.map((module) => {
      const rows = sourceObservations.rows.filter((row) => row.sourceRowId.startsWith(module.module + ':'));
      assert.equal(rows.length, module.rowCount, 'source observation module rows 无法复原：' + module.module);
      const templateDigestMap = module.templateDigestMap ?? Object.fromEntries(module.templateDigestMapPaths.map((path) => [
        path, sourceObservations.index.templateDigestMap[path],
      ]));
      const body = {
        schemaVersion: 'ofsl-v2-generator-observation-1',
        scope: 'source-idl-and-rendered-c-abi-only',
        module: module.module,
        idlPath: 'ofsl/idl/' + module.module + '/' + module.module + '.json',
        idlDigest: module.idlDigest,
        cAbiArtifactDigest: module.cAbiArtifactDigest,
        generatorDigestMap: sourceObservations.index.generatorDigestMap,
        templateDigestMap,
        rows,
      };
      assert.equal(module.observationDigest, sha256OfCanonicalJson(body),
        'source observation module digest 漂移：' + module.module);
      const changedRows = rows.map((row) => {
        if (row.sourceRowId !== mutationRowId || acceptNullMutation) return row;
        mutationCount += 1;
        return { ...row, resourceResult: null };
      });
      if (changedRows.every((row, index) => row === rows[index])) {
        return { ...body, observationDigest: module.observationDigest };
      }
      return { ...body, rows: changedRows, observationDigest: sha256OfCanonicalJson({ ...body, rows: changedRows }) };
    });
    assert.equal(mutationCount, acceptNullMutation ? 0 : 1,
      '隔离 observation mutation 必须符合测试显式选择');
    const inputPaths = new Set([
      'ofsl/registry/modules.json',
      'ofsl/registry/sdk-targets.json',
      'packages/ofsl-runtime/package.json',
    ]);
    for (const path of inputPaths) {
      const sourcePath = resolve(repoRoot, path);
      const fixturePath = resolve(root, path);
      mkdirSync(dirname(fixturePath), { recursive: true });
      copyFileSync(sourcePath, fixturePath);
    }
    writeFileSync(resolve(root, 'README.md'),
      '中文说明：这是一次性隔离候选读回 fixture。actual 来自当前 DSL 的原 Compiler 与原 Generator；负例只通过原 observation writer 改写固定字段。退出时由 finally 删除。\n',
      'utf8');
    const observationIndexDocument = materializeGenerationObservations(mutatedObservations, { root });
    const observations = readGenerationObservationCorpus({ root });
    const fixtureRows = sourceExpectation.rows;
    const { aggregateDigest: _aggregateDigest, indexDigest: _indexDigest, parts: _parts, rowCount: _rowCount, ...targetMetadata } = targetIndex;
    targetMetadata.sourceExpectation = {
      schemaVersion: sourceExpectation.schemaVersion,
      sourceCommit: sourceExpectation.sourceCommit,
      currentInventoryDigest: sourceExpectation.currentInventoryDigest,
      expectationDigest: sourceExpectation.expectationDigest,
    };
    materializeTargetDecisionIndex(fixtureRows, { root, metadata: targetMetadata });
    writeFreshCurrentInventory(root, sourceExpectation);
    materializeGenerationArtifactIndex(generatorSnapshot.artifactPlans, { generationObservationIndex: observationIndexDocument, root });
    withFixtureOutputLayout(root, () => run({ root, targetRows: fixtureRows, observations }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function withFixtureOutputLayout(outputBaseRoot, callback) {
  const key = OFSL_OUTPUT_LAYOUT_BINDING_ENV;
  const previous = process.env[key];
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot, mode: 'development' });
  const fixtureEnvironment = createOfslOutputLayoutEnvironment(layout, process.env);
  // 临时候选的读回必须和刚生成的 Output root 使用同一绑定，避免继承外层候选路径。
  process.env[key] = fixtureEnvironment[key];
  try {
    return callback();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

export function prepareFreshGeneratorInputs(root, sourceExpectation, activeUnits = ACTIVE_UNITS) {
  const failures = [];
  const registryModules = [...listActiveModuleNames(failures)].sort();
  const requestedModules = [...activeUnits].sort();
  assert.deepEqual(failures, [], '读取 Generator active registry 失败');
  assert.deepEqual(requestedModules, registryModules, 'fresh Generator fixture 必须显式使用全部 active registry module');
  const producerInputDigest = digestProducerInputs();
  const cacheKey = sha256OfCanonicalJson({
    sourceInventoryDigest: sourceExpectation.currentInventoryDigest,
    sourceExpectationDigest: sourceExpectation.expectationDigest,
    producerInputDigest,
    activeModules: requestedModules,
  });
  if (!freshGeneratorSnapshot || freshGeneratorSnapshot.cacheKey !== cacheKey) {
    freshGeneratorSnapshot = createFreshGeneratorSnapshot(sourceExpectation, requestedModules, producerInputDigest, cacheKey);
  }
  copyGeneratedFiles(root, freshGeneratorSnapshot.generatedFiles);
  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: root, mode: 'development' });
  assert.ok(existsSync(resolve(layout.paths.generated, 'wasm', 'atomic', 'exports.cmake')),
    'fresh Generator fixture 必须将 WASM 产物复制到配置派生的 generated 根');
  return freshGeneratorSnapshot;
}

function createFreshGeneratorSnapshot(sourceExpectation, activeModules, producerInputDigest, cacheKey) {
  const failures = [];
  const evidenceRoot = process.env.OFSL_MIGRATION_TEST_DIRECTORY
    ? resolve(process.env.OFSL_MIGRATION_TEST_DIRECTORY, 'fresh-generator-fixture')
    : resolve(repoRoot, 'temp', 'plan0042-source-expectation-acceptance-20261009', 'fresh-generator-fixture');
  const projectTemp = resolve(repoRoot, 'temp');
  const evidenceRelative = relative(projectTemp, evidenceRoot);
  assert.ok(evidenceRelative && !evidenceRelative.startsWith('..') && !isAbsolutePath(evidenceRelative),
    'Generator fixture 临时目录必须位于本仓库 temp/**');
  for (let current = evidenceRoot; current !== projectTemp; current = dirname(current)) {
    if (existsSync(current)) assert.equal(lstatSync(current).isSymbolicLink(), false, `临时目录禁止链接：${current}`);
  }
  assert.equal(lstatSync(projectTemp).isSymbolicLink(), false);
  mkdirSync(evidenceRoot, { recursive: true });
  const producerRoot = mkdtempSync(resolve(evidenceRoot, 'source-generator-'));
  writeFileSync(resolve(producerRoot, 'README.md'),
    '中文说明：本目录由当前 Source DSL 经原 Compiler 与原 Generator 生成，仅供本轮 post-cutover fixture 验证；未读取历史 observation/candidate 作为 actual，未写入 canonical Source 或冻结 reports。\n',
    'utf8');

  const compilerArgs = [
    resolve(repoRoot, 'scripts/compiler/compile-dsl.mjs'), '--profile', 'v2',
    ...activeModules.flatMap((moduleName) => ['--module', moduleName]),
    '--out-dir', producerRoot,
  ];
  const compiler = spawnSync(process.execPath, compilerArgs, {
    cwd: repoRoot,
    shell: false,
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
    encoding: 'utf8',
    env: childEnvironmentWithExactMainTrust(),
  });
  writeFileSync(resolve(producerRoot, 'compiler.stdout.log'), compiler.stdout ?? '', 'utf8');
  writeFileSync(resolve(producerRoot, 'compiler.stderr.log'), compiler.stderr ?? '', 'utf8');
  assert.equal(compiler.error, undefined, `原 Compiler fixture 执行失败：${compiler.error?.message ?? ''}`);
  assert.equal(compiler.status, 0,
    `原 Compiler fixture 必须成功：\n${compiler.stderr ?? ''}\n${compiler.stdout ?? ''}`);

  const jobs = activeModules.map((moduleName) => ({
    moduleName,
    idlPath: resolve(producerRoot, `ofsl/idl/${moduleName}/${moduleName}.json`),
    sdkSurface: resolveModuleSdkSurface(moduleName, failures),
    sdkTargetIds: resolveModuleSdkTargetIds(moduleName, failures),
    coreBinding: resolveModuleCoreBinding(moduleName, failures),
  }));
  assert.deepEqual(failures, [], '构造原 Generator active jobs 失败');
  const producerLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: producerRoot, mode: 'development' });
  const generated = runGenerator({
    jobs,
    outputRoot: producerRoot,
    generatedRoot: producerLayout.paths.generated,
    mode: producerLayout.paths.mode,
    packageLicense: producerLayout.config.license,
    apiPath: producerLayout.config.api,
    candidateManifest: true,
  });
  assert.deepEqual(generated.failures, [], `原 Generator fixture 失败：${generated.failures.join('\n')}`);

  const observations = readGenerationObservationCorpus({ root: producerRoot });
  assert.deepEqual(observations.index.modules.map((module) => module.module).sort(), activeModules,
    'fresh actual observation 必须覆盖全部 active module');
  assert.equal(observations.rows.length, sourceExpectation.rowCount,
    'fresh actual observation 行数必须匹配当前 Source inventory 覆盖');
  const loadTarget = sourceExpectation.rows.find((row) => row.rowId === 'atomic:method:Atomic.valueLoad');
  assert.ok(loadTarget, 'Source expected 缺少 Atomic.valueLoad');
  const actualLoad = sourceObservationForTarget(loadTarget, indexSourceObservations(observations.rows));
  assert.equal(actualLoad.publicVerb, 'load', '真实 Generator actual 必须反映当前 DSL 的 Atomic.valueLoad publicVerb');

  const generatedFiles = snapshotGeneratedFiles(producerRoot);
  const metadata = {
    schemaVersion: 'ofsl-v2-source-generator-fixture-1',
    producer: 'scripts/compiler/compile-dsl.mjs + scripts/generator/generate-from-idl.mjs#runGenerator',
    sourceRoot: repoRoot,
    sourceInventoryDigest: sourceExpectation.currentInventoryDigest,
    sourceExpectationDigest: sourceExpectation.expectationDigest,
    producerInputDigest,
    cacheKey,
    compilerArgs: ['--profile', 'v2', ...activeModules.flatMap((moduleName) => ['--module', moduleName]), '--out-dir', '<producerRoot>'],
    generator: { candidateManifest: true, jobs: activeModules.map((moduleName) => ({ moduleName, idlPath: `ofsl/idl/${moduleName}/${moduleName}.json` })) },
    observationIndexDigest: observations.index.indexDigest,
    artifactIndexDigest: generated.generationArtifactIndex?.indexDigest,
    actualAtomicValueLoad: { sourceRowId: actualLoad.sourceRowId, publicVerb: actualLoad.publicVerb },
    outputs: [...generatedFiles].map(([path, bytes]) => ({ path, sha256: createHash('sha256').update(bytes).digest('hex') })),
  };
  writeFileSync(resolve(producerRoot, 'producer-metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  return { cacheKey, producerRoot, generatedFiles, artifactPlans: generated.artifactPlans };
}

function snapshotGeneratedFiles(root) {
  const files = new Map();
  const visit = (directory, prefix = '') => {
    for (const entry of readdirSync(resolve(root, prefix), { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (relativePath === 'README.md' || relativePath.endsWith('.log') || relativePath === 'producer-metadata.json') continue;
      if (entry.isDirectory()) visit(directory, relativePath);
      else if (entry.isFile()) files.set(relativePath, readFileSync(resolve(root, relativePath)));
    }
  };
  visit(root);
  return files;
}

function copyGeneratedFiles(root, generatedFiles) {
  for (const [relativePath, bytes] of generatedFiles) {
    const destination = resolve(root, relativePath);
    const relation = relative(root, destination);
    assert.ok(relation && !relation.startsWith('..') && !isAbsolutePath(relation), `Generator fixture 输出路径越界：${relativePath}`);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
  }
}

function digestProducerInputs() {
  const inputs = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const absolute = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) inputs.push({
        path: relative(repoRoot, absolute).replaceAll('\\', '/'),
        sha256: createHash('sha256').update(readFileSync(absolute)).digest('hex'),
      });
    }
  };
  for (const directory of ['scripts/compiler', 'scripts/generator']) visit(resolve(repoRoot, directory));
  for (const path of [
    'ofsl/registry/modules.json',
    'ofsl/registry/sdk-targets.json',
    'openfsn.package.json',
    'packages/package-config/src/packagePaths.ts',
    'scripts/lib/ofsl-output-layout.mjs',
    'scripts/lib/ofsl-package-config.mjs',
    'package.json',
  ]) {
    const absolute = resolve(repoRoot, path);
    inputs.push({ path, sha256: createHash('sha256').update(readFileSync(absolute)).digest('hex') });
  }
  return sha256OfCanonicalJson(inputs.sort((left, right) => left.path.localeCompare(right.path)));
}

export function childEnvironmentWithExactMainTrust() {
  const environment = { ...process.env };
  const count = Number(environment.GIT_CONFIG_COUNT ?? '0');
  assert.ok(Number.isInteger(count) && count >= 0, 'GIT_CONFIG_COUNT 必须是非负整数');
  const entries = [];
  const expectedMain = normalizeGitPath(repoRoot);
  for (let index = 0; index < count; index += 1) {
    const key = environment[`GIT_CONFIG_KEY_${index}`];
    const value = environment[`GIT_CONFIG_VALUE_${index}`];
    assert.equal(typeof key, 'string', `GIT_CONFIG_KEY_${index} 缺失`);
    assert.equal(typeof value, 'string', `GIT_CONFIG_VALUE_${index} 缺失`);
    if (key.toLowerCase() === 'safe.directory' && normalizeGitPath(value) !== expectedMain) continue;
    entries.push([key, value]);
  }
  for (const key of Object.keys(environment)) {
    if (/^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/u.test(key)) delete environment[key];
  }
  environment.GIT_CONFIG_COUNT = String(entries.length);
  entries.forEach(([key, value], index) => {
    environment[`GIT_CONFIG_KEY_${index}`] = key;
    environment[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return environment;
}

function normalizeGitPath(value) {
  return value.replaceAll('\\', '/').replace(/\/+$/u, '').toLowerCase();
}

function isAbsolutePath(value) {
  return /^[a-z]:[\\/]/iu.test(value) || value.startsWith('\\\\') || value.startsWith('/');
}

export function writeFreshCurrentInventory(root, sourceExpectation) {
  const command = spawnSync(process.execPath, [
    resolve(repoRoot, 'tests/migration/v2/checkBatchA.mjs'),
    '--write', '--output-root', root,
  ], {
    cwd: repoRoot,
    shell: false,
    timeout: 60_000,
    maxBuffer: 1 * 1024 * 1024,
    encoding: 'utf8',
    env: childEnvironmentWithExactMainTrust(),
  });
  assert.equal(command.error, undefined, `原 current inventory writer 启动失败：${command.error?.message ?? ''}`);
  const report = JSON.parse(command.stdout);
  assert.equal(report.inventoryRows, sourceExpectation.rowCount, 'current inventory writer 行数与 Source expected 不一致');
  const index = JSON.parse(readFileSync(resolve(root, 'tests/migration/v2/current-inventory.json'), 'utf8'));
  assert.equal(index.sourceInventoryDigest, sourceExpectation.currentInventoryDigest,
    'fresh current inventory 必须绑定当前 Source digest');
  assert.equal(index.aggregate.rowsDigest, sourceExpectation.materializedCurrentRowsDigest,
    'fresh current inventory 必须与当前 Source rows digest 一致');
  const { indexDigest, ...withoutDigest } = index;
  assert.equal(indexDigest, sha256OfCanonicalJson(withoutDigest), 'fresh current inventory indexDigest 必须覆盖 Source binding');
}
