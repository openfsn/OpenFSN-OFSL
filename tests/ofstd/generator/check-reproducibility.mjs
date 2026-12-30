import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
import {
  findTargetById,
  listModuleNames,
  loadModulesRegistry,
  loadSdkTargetsRegistry,
  resolveModuleSdkTargetIds,
} from '../../../scripts/generator/load-sdk-targets.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const tempRoot = mkRepoTempDir(repoRoot, ['tests', 'generator-reproducibility'], 'run');
const firstRoot = resolve(tempRoot, 'first');
const secondRoot = resolve(tempRoot, 'second');
const invalidOptionProbeRoot = resolve(tempRoot, 'invalid-option-negative');
const moduleNames = listModuleNames();

try {
  const registry = loadSdkTargetsRegistry();
  const modules = loadModulesRegistry();
  const activeTargetIds = [...new Set(moduleNames.flatMap((moduleName) => (
    resolveModuleSdkTargetIds(moduleName)
  )))].sort();
  assert.deepEqual(activeTargetIds, ['cpp_sdk', 'ts'], '默认 active target 必须仅为 TS/C++');
  for (const targetId of activeTargetIds) {
    assert.equal(findTargetById(registry, targetId)?.supportStatus, 'active');
  }

  const rootBefore = snapshotRepoGeneratedTrees();
  const gates = runFocusedGates();
  const frozenDslInputs = snapshotPaths([
    'ofsl/dsl/modules',
    'ofsl/registry/modules.json',
    'ofsl/registry/sdk-targets.json',
  ]);
  compileTo(firstRoot);
  assert.deepEqual(snapshotPaths([
    'ofsl/dsl/modules',
    'ofsl/registry/modules.json',
    'ofsl/registry/sdk-targets.json',
  ]), frozenDslInputs, '两次生成期间 DSL/target 输入不得漂移');
  compileTo(secondRoot);
  compareRootFiles(firstRoot, secondRoot, 'IR/IDL');

  generateActive(firstRoot, firstRoot, modules);
  generateActive(firstRoot, secondRoot, modules);
  const firstFiles = compareRootFiles(firstRoot, secondRoot, 'active generator artifacts');
  const generatorFiles = firstFiles.filter((path) => !path.startsWith('ofsl/'));
  assert.ok(generatorFiles.length > 0, '默认 Generator 必须生成 active artifact');
  assertNoNodeSdkOutput(firstRoot);
  assertNoNodeSdkOutput(secondRoot);

  const categoryCounts = countCategories(generatorFiles);
  assert.ok(categoryCounts['C header'] > 0, '必须存在可做 shadow diff 的 C header');
  assert.ok(categoryCounts['C glue'] > 0, '必须存在 C glue');
  assert.ok(categoryCounts['TypeScript SDK'] > 0, '必须存在 TypeScript SDK');
  assert.ok(categoryCounts['C++ SDK'] > 0, '必须存在 C++ SDK');
  assert.ok(categoryCounts['WASM exports'] > 0, '必须存在 WASM exports.cmake');
  checkShadowHeaders(firstRoot);

  const invalidOptionProbe = runNode([
    'scripts/generator/generate-from-idl.mjs',
    resolve(firstRoot, 'ofsl/idl/crypto_primitives/crypto_primitives.json'),
    '--unsupported-generator-option',
    '--out-dir',
    invalidOptionProbeRoot,
  ]);
  assert.notEqual(invalidOptionProbe.status, 0, formatFailure('unsupported generator option', invalidOptionProbe));
  assert.equal(existsSync(invalidOptionProbeRoot), false, '非法 Generator 参数不得创建输出目录');
  assertNoNodeSdkOutput(firstRoot);
  assertNoNodeSdkOutput(secondRoot);

  runMutationChecks(firstRoot, secondRoot, generatorFiles);
  compareRootFiles(firstRoot, secondRoot, 'restored active generator artifacts');
  checkShadowHeaders(firstRoot);
  assert.deepEqual(snapshotRepoGeneratedTrees(), rootBefore, '生成过程不得污染根目录产物');

  console.log([
    `[OFSTD generator reproducibility] modules=${moduleNames.length}`,
    `compilerFiles=${countFiles(firstRoot, isCompilerArtifact)}`,
    `generatorFiles=${generatorFiles.length}`,
    `comparisonItems=${firstFiles.length}`,
    `active=${activeTargetIds.join(',')}`,
    `gates=${gates.join(',')}`,
    `shadowHeaders=${categoryCounts['C header']}`,
  ].join(' '));
} finally {
  cleanupRepoTempDir(repoRoot, tempRoot);
  cleanupEmptyDirectory(resolve(repoRoot, 'temp/tests/generator-reproducibility'));
}

function compileTo(outputRoot) {
  const result = runNode([
    'scripts/compiler/compile-dsl.mjs',
    '--all-modules',
    '--profile',
    'v2',
    '--out-dir',
    outputRoot,
  ]);
  assert.equal(result.status, 0, formatFailure(`compiler generation ${outputRoot}`, result));
}

function generateActive(inputRoot, outputRoot, modules) {
  for (const moduleName of moduleNames) {
    const idlPath = resolve(inputRoot, modules.modules[moduleName].idl);
    const result = runNode([
      'scripts/generator/generate-from-idl.mjs',
      idlPath,
      '--out-dir',
      outputRoot,
    ]);
    assert.equal(result.status, 0, formatFailure(`generator ${moduleName}`, result));
  }
}

function compareRootFiles(leftRoot, rightRoot, label, rightFilesOverride = null) {
  const leftFiles = listFiles(leftRoot);
  const rightFiles = rightFilesOverride ?? listFiles(rightRoot);
  assert.deepEqual(rightFiles, leftFiles, `${label}: 相对路径/顺序不一致`);
  for (const path of leftFiles) {
    const left = readFileSync(resolve(leftRoot, path));
    const right = readFileSync(resolve(rightRoot, path));
    assert.equal(right.equals(left), true, `${label}: ${path} 字节不一致`);
  }
  return leftFiles;
}

function checkShadowHeaders(generatedRoot) {
  const headers = listFiles(generatedRoot).filter(isCHeader);
  assert.ok(headers.length > 0, '生成结果缺少 C header');
  for (const path of headers) {
    const managedPath = resolve(repoRoot, path);
    assert.equal(existsSync(managedPath), true, `受管 C header 缺失：${path}`);
    assert.equal(
      readFileSync(resolve(generatedRoot, path)).equals(readFileSync(managedPath)),
      true,
      `C header shadow diff：${path}`,
    );
  }
}

function assertNoNodeSdkOutput(root) {
  assert.equal(existsSync(resolve(root, 'dist/node')), false, 'Generator 不得生成已删除的 Node SDK target');
}

function runMutationChecks(first, second, generatorFiles) {
  const ordered = [...generatorFiles];
  assert.ok(ordered.length > 1, '顺序负例需要多个生成文件');
  assert.throws(
    () => compareRootFiles(first, second, '顺序负例', [...ordered].reverse()),
    /相对路径\/顺序不一致/,
    '顺序篡改必须被捕获',
  );

  const stalePath = generatorFiles.find((path) => path.startsWith('dist/ts/'));
  assert.ok(stalePath, 'stale 负例需要 TypeScript artifact');
  const staleFile = resolve(second, stalePath);
  const staleBytes = readFileSync(staleFile);
  try {
    writeFileSync(staleFile, Buffer.concat([staleBytes, Buffer.from('\n// stale mutation\n', 'utf8')]));
    assert.throws(
      () => compareRootFiles(first, second, 'stale mutation'),
      /字节不一致/,
      'stale 篡改必须被捕获',
    );
  } finally {
    writeFileSync(staleFile, staleBytes);
  }

  const headerPath = generatorFiles.find(isCHeader);
  const headerFile = resolve(second, headerPath);
  const headerBytes = readFileSync(headerFile);
  try {
    writeFileSync(headerFile, Buffer.concat([headerBytes, Buffer.from('\n/* header mutation */\n', 'utf8')]));
    assert.throws(
      () => checkShadowHeaders(second),
      /C header shadow diff/,
      'header shadow 篡改必须被捕获',
    );
  } finally {
    writeFileSync(headerFile, headerBytes);
  }

  const nodeSdkDirectory = resolve(second, 'dist/node');
  const nodeSdkPath = resolve(nodeSdkDirectory, 'negative-node-sdk-marker.txt');
  try {
    mkdirSync(nodeSdkDirectory, { recursive: true });
    writeFileSync(nodeSdkPath, 'temporary removed-target marker\n', 'utf8');
    assert.throws(
      () => assertNoNodeSdkOutput(second),
      /已删除的 Node SDK target/,
      'Node SDK target 漂移必须被捕获',
    );
  } finally {
    rmSync(nodeSdkPath, { force: true });
  }
}

function countCategories(paths) {
  const counts = {
    'C header': 0,
    'C glue': 0,
    'TypeScript SDK': 0,
    'C++ SDK': 0,
    'WASM exports': 0,
  };
  for (const path of paths) {
    if (isCHeader(path)) counts['C header'] += 1;
    if (path.startsWith('dist/cpp/') && /_c_api(?:\.part-\d{3})?\.cpp$/.test(path)) counts['C glue'] += 1;
    if (path.startsWith('dist/ts/')) counts['TypeScript SDK'] += 1;
    if (path.startsWith('dist/cpp_sdk/')) counts['C++ SDK'] += 1;
    if (path.startsWith('dist/wasm/') && path.endsWith('exports.cmake')) counts['WASM exports'] += 1;
  }
  return counts;
}

function snapshotRepoGeneratedTrees() {
  return snapshotPaths([
    'ofsl/dsl/modules',
    'ofsl/registry/modules.json',
    'ofsl/registry/sdk-targets.json',
    'ofsl/ir',
    'ofsl/idl',
    'ofsl/registry/errors.json',
    'cpp',
    'dist',
  ]);
}

function snapshotPaths(paths) {
  const snapshot = {};
  for (const relativePath of paths) {
    const absolutePath = resolve(repoRoot, relativePath);
    if (!existsSync(absolutePath)) continue;
    if (statSync(absolutePath).isDirectory()) {
      for (const child of listFiles(absolutePath)) {
        const childAbsolutePath = resolve(absolutePath, child);
        snapshot[relative(resolve(repoRoot), childAbsolutePath).split(sep).join('/')] = readFileSync(childAbsolutePath).toString('base64');
      }
    } else {
      snapshot[relative(resolve(repoRoot), absolutePath).split(sep).join('/')] = readFileSync(absolutePath).toString('base64');
    }
  }
  return snapshot;
}

function countFiles(root, predicate) {
  return listFiles(root).filter(predicate).length;
}

function isCompilerArtifact(path) {
  return path.startsWith('ofsl/ir/')
    || path.startsWith('ofsl/idl/')
    || path === 'ofsl/registry/errors.json';
}

function isCHeader(path) {
  return (path.startsWith('cpp/c_api/') || path.startsWith('cpp/runtime/'))
    && path.endsWith('.h');
}

function listFiles(root) {
  const files = [];
  if (!existsSync(root)) return files;

  function visit(current) {
    for (const entry of readdirSync(current).sort()) {
      const child = resolve(current, entry);
      if (statSync(child).isDirectory()) {
        visit(child);
      } else {
        files.push(relative(root, child).split(sep).join('/'));
      }
    }
  }

  visit(root);
  return files;
}

function cleanupEmptyDirectory(directory) {
  if (existsSync(directory) && readdirSync(directory).length === 0) {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runNode(args) {
  return spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 120_000,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
}

function runFocusedGates() {
  const gates = [
    ['compiler', ['scripts/compiler/compile-dsl.mjs', '--check', '--all-modules', '--profile', 'v2']],
    ['generator', [
      'scripts/generator/generate-from-idl.mjs',
      '--check',
      '--all-modules',
      '--allow-partial-dist',
    ]],
    ['schema', [
      'scripts/schema/validate-ofsl-schemas.mjs',
      'ofsl/schema/*.schema.json',
      'ofsl/registry/verify-ir-rules.json',
      'ofsl/registry/errors.json',
      'ofsl/registry/sdk-targets.json',
      'ofsl/registry/modules.json',
      'generator/src/idlc-schema-map.json',
      'ofsl/ir/**/*.json',
      'ofsl/idl/**/*.json',
    ]],
    ['sdk-target-registry', ['scripts/quality/check-sdk-target-registry.mjs']],
    ['template-contract', ['scripts/generator/check-template-contracts.mjs']],
  ];
  for (const [name, args] of gates) {
    const result = runNode(args);
    assert.equal(result.status, 0, formatFailure(`focused gate ${name}`, result));
  }
  return gates.map(([name]) => `${name}:0`);
}

function formatFailure(label, result) {
  const output = [result.stdout, result.stderr, result.error?.message]
    .filter(Boolean)
    .join('\n')
    .trim()
    .split(/\r?\n/)
    .slice(0, 8)
    .join('\n');
  return `${label} failed: status=${result.status}\n${output}`;
}
