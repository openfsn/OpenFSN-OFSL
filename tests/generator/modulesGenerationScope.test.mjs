import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import test from 'node:test';

import {
  parseCli,
  resolveEmitJobs,
  runGenerator,
} from '../../scripts/generator/generate-from-idl.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const ownedTempRoot = resolve(repoRoot, 'temp/generator-modules-selection-20261012');
const modules = ['numeric', 'math'];
const moduleList = modules.join(',');

ensureOwnedTempRoot();

test('CLI 与程序化 moduleNames 只解析请求的当前 IDL 模块并保留顺序', () => {
  const cli = parseCli(['--modules', moduleList]);
  assert.deepEqual(cli.moduleNames, modules);

  const cliFailures = [];
  const cliJobs = resolveEmitJobs(cli, cliFailures);
  assert.deepEqual(cliFailures, []);
  assert.deepEqual(cliJobs.map((job) => job.moduleName), modules);

  const apiFailures = [];
  const apiJobs = resolveEmitJobs({ moduleNames: modules }, apiFailures);
  assert.deepEqual(apiFailures, []);
  assert.deepEqual(apiJobs.map((job) => job.moduleName), modules);
});

test('CLI 拒绝空项、空白项、重复项、重复参数与冲突的范围选择器', () => {
  const invalidArguments = [
    ['--modules'],
    ['--modules', ''],
    ['--modules', ',numeric'],
    ['--modules', 'numeric,,math'],
    ['--modules', 'numeric,'],
    ['--modules', 'numeric, math'],
    ['--modules', 'numeric,numeric'],
    ['--modules', 'numeric', '--modules', 'math'],
    ['--modules', 'numeric', '--module', 'math'],
    ['--modules', 'numeric', '--all-modules'],
    ['--modules', 'numeric', 'ofsl/idl/numeric/numeric.json'],
  ];

  for (const args of invalidArguments) {
    assert.throws(() => parseCli(args), (error) => error instanceof Error
      && error.message.includes('--modules')
      && !error.message.includes('unsupported generator option'));
  }
});

test('--modules 与正式候选 evidence 互斥', () => {
  const cliArguments = [
    '--modules', moduleList,
    '--candidate-manifest',
    '--mode', 'release',
    '--candidate-id', 'modules-selection-test',
  ];
  assert.throws(() => parseCli(cliArguments), /candidate-manifest.*modules|modules.*candidate-manifest/u);

  const testRoot = makeTestRoot();
  const cliOutputRoot = createOutputRoot(testRoot, 'candidate-manifest-cli');
  const outputRoot = createOutputRoot(testRoot, 'candidate-manifest-api');
  try {
    const cliResult = runGeneratorCli({
      kind: 'candidate-manifest',
      moduleList,
      candidateId: 'modules-selection-test',
    }, cliOutputRoot);
    assert.notEqual(cliResult.status, 0);
    assert.match(`${cliResult.stdout}\n${cliResult.stderr}`, /candidate-manifest.*modules|modules.*candidate-manifest/u);
    assert.deepEqual(snapshotRawBytes(cliOutputRoot), new Map(), 'CLI 互斥拒绝前不得写产物');

    const result = runGenerator({
      jobs: [],
      moduleNames: modules,
      candidateManifest: true,
      outputRoot,
    });
    assert.match(result.failures.join('\n'), /candidate-manifest.*modules|modules.*candidate-manifest/u);
    assert.deepEqual(snapshotRawBytes(outputRoot), new Map(), '互斥拒绝前不得写产物');
  } finally {
    removeTestRoot(testRoot);
  }
});

test('程序化 moduleNames 拒绝空、重复和未知模块且不产生部分 jobs', () => {
  for (const moduleNames of [[], ['numeric', 'numeric'], ['numeric', '__unknown_module__']]) {
    const failures = [];
    assert.deepEqual(resolveEmitJobs({ moduleNames }, failures), []);
    assert.notDeepEqual(failures, [], `必须拒绝 moduleNames=${JSON.stringify(moduleNames)}`);
  }
});

test('jobs 与 moduleNames 同时提供时真实 API fail-closed 且不写产物', () => {
  const resolutionFailures = [];
  const [mathJob] = resolveEmitJobs({ moduleName: 'math' }, resolutionFailures);
  assert.deepEqual(resolutionFailures, []);
  assert.equal(mathJob.moduleName, 'math');

  const testRoot = makeTestRoot();
  const outputRoot = createOutputRoot(testRoot, 'conflicting-job-sources');
  try {
    const beforeEntries = readdirSync(outputRoot).sort();
    const result = runGenerator({
      jobs: [mathJob],
      moduleNames: ['numeric'],
      outputRoot,
    });
    assert.deepEqual(readdirSync(outputRoot).sort(), beforeEntries, 'job 来源冲突拒绝前不得写产物');
    assert.deepEqual(result.failures, ['jobs 与 moduleNames 不得同时指定；请只提供一种 job 来源']);
  } finally {
    removeTestRoot(testRoot);
  }
});

test('未知后续模块在 CLI 写入前 fail-closed', () => {
  const testRoot = makeTestRoot();
  const outputRoot = createOutputRoot(testRoot, 'unknown-module');
  try {
    const result = runGeneratorCli({ kind: 'modules', moduleList: 'numeric,__unknown_module__' }, outputRoot);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /__unknown_module__|未知|current IDL/u);
    assert.deepEqual(snapshotRawBytes(outputRoot), new Map(), 'unknown module 拒绝前不得写产物');
  } finally {
    removeTestRoot(testRoot);
  }
});

test('后续 IDL job 准备失败时不得留下前一模块产物', () => {
  const failures = [];
  const [numericJob] = resolveEmitJobs({ moduleName: 'numeric' }, failures);
  const [cryptoJob] = resolveEmitJobs({ moduleName: 'crypto_primitives' }, failures);
  assert.deepEqual(failures, []);

  const testRoot = makeTestRoot();
  const outputRoot = createOutputRoot(testRoot, 'late-idl-failure');
  try {
    const result = runGenerator({
      jobs: [numericJob, { ...cryptoJob, idlPath: 'baseline/idl/0.1.0/crypto.json' }],
      outputRoot,
    });
    assert.ok(result.failures.some((failure) => failure.includes('accepts only explicit IDL schema 2.0.0 / 2.1.0; received 1.0.0')));
    assert.deepEqual(snapshotRawBytes(outputRoot), new Map(), '后续 IDL 失败前不得写入前一模块');
  } finally {
    removeTestRoot(testRoot);
  }
});

test('批量生成与逐模块生成 raw bytes 相同，批量 check 覆盖后续模块且不写盘', () => {
  const testRoot = makeTestRoot();
  const singleRoots = modules.map((moduleName) => createOutputRoot(testRoot, `single-${moduleName}`));
  const batchRoot = createOutputRoot(testRoot, 'batch');
  const singleLayouts = singleRoots.map(resolveGeneratorLayout);
  const batchLayout = resolveGeneratorLayout(batchRoot);

  try {
    const singleSnapshots = modules.map((moduleName, index) => {
      const result = runGeneratorCli({ kind: 'module', moduleName }, singleRoots[index]);
      assert.equal(result.status, 0, formatProcessResult(result));
      return comparableSnapshot(snapshotRawBytes(singleRoots[index]), singleRoots[index], singleLayouts[index]);
    });
    const batchResult = runGeneratorCli({ kind: 'modules', moduleList }, batchRoot);
    assert.equal(batchResult.status, 0, formatProcessResult(batchResult));

    const expectedBytes = mergeSnapshots(singleSnapshots);
    const batchBytes = comparableSnapshot(snapshotRawBytes(batchRoot), batchRoot, batchLayout);
    assertSnapshotsEqual(batchBytes, expectedBytes, '批量与逐模块生成的文件集合/raw bytes 必须一致');

    const beforeProgrammaticCheck = snapshotRawBytes(batchRoot);
    const programmatic = runGenerator({
      moduleNames: modules,
      checkOnly: true,
      outputRoot: batchRoot,
      generatedRoot: batchLayout.paths.generated,
      mode: batchLayout.paths.mode,
      candidateId: batchLayout.paths.candidateId,
    });
    assert.deepEqual(programmatic.failures, []);
    assert.deepEqual(programmatic.jobs.map((job) => job.moduleName), modules);
    assertSnapshotsEqual(snapshotRawBytes(batchRoot), beforeProgrammaticCheck, '程序化 check 不得写产物');

    const beforeCliCheck = snapshotRawBytes(batchRoot);
    const checkResult = runGeneratorCli({ kind: 'check-modules', moduleList }, batchRoot);
    assert.equal(checkResult.status, 0, formatProcessResult(checkResult));
    assertSnapshotsEqual(snapshotRawBytes(batchRoot), beforeCliCheck, '批量 check 不得写产物');

    const numericPaths = new Set(singleSnapshots[0].keys());
    const generatedKeyPrefix = `cache/${batchLayout.config.directories.build.generated.replaceAll('\\', '/')}/`;
    const mathOnlyPath = [...singleSnapshots[1].keys()].find((path) => path.startsWith(generatedKeyPrefix) && !numericPaths.has(path));
    assert.ok(mathOnlyPath, 'math 必须有可单独验证的生成文件');
    writeFileSync(resolve(batchLayout.paths.generated, mathOnlyPath.slice(generatedKeyPrefix.length)), Buffer.concat([
      singleSnapshots[1].get(mathOnlyPath),
      Buffer.from([0]),
    ]));
    const corruptedBytes = snapshotRawBytes(batchRoot);

    const driftResult = runGeneratorCli({ kind: 'check-modules', moduleList }, batchRoot);
    assert.notEqual(driftResult.status, 0, 'math 后续模块的产物漂移必须被批量 check 捕获');
    assertSnapshotsEqual(snapshotRawBytes(batchRoot), corruptedBytes, '失败的 check 不得修复或改写产物');
  } finally {
    removeTestRoot(testRoot);
  }
});

function resolveGeneratorLayout(outputRoot) {
  return resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: outputRoot,
    mode: 'development',
  });
}

function runGeneratorCli(selection, outputRoot) {
  const layout = resolveGeneratorLayout(outputRoot);
  const environment = createOfslOutputLayoutEnvironment(layout);
  if (selection.kind === 'module' || selection.kind === 'modules') {
    const selector = selection.kind === 'module' ? '--module' : '--modules';
    const moduleValue = selection.kind === 'module' ? selection.moduleName : selection.moduleList;
    return spawnSync(process.execPath, [
      'scripts/generator/generate-from-idl.mjs', selector, moduleValue, '--out-dir', outputRoot,
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout: 60000,
      maxBuffer: 4194304,
      windowsHide: true,
      env: {
        ...process.env,
        OPENFSN_OFSL_OUTPUT_LAYOUT: environment.OPENFSN_OFSL_OUTPUT_LAYOUT,
      },
    });
  }
  if (selection.kind === 'check-modules') {
    return spawnSync(process.execPath, [
      'scripts/generator/generate-from-idl.mjs', '--check', '--modules', selection.moduleList, '--out-dir', outputRoot,
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout: 60000,
      maxBuffer: 4194304,
      windowsHide: true,
      env: {
        ...process.env,
        OPENFSN_OFSL_OUTPUT_LAYOUT: environment.OPENFSN_OFSL_OUTPUT_LAYOUT,
      },
    });
  }
  if (selection.kind === 'candidate-manifest') {
    return spawnSync(process.execPath, [
      'scripts/generator/generate-from-idl.mjs', '--modules', selection.moduleList,
      '--candidate-manifest', '--mode', 'release', '--candidate-id', selection.candidateId,
      '--out-dir', outputRoot,
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout: 60000,
      maxBuffer: 4194304,
      windowsHide: true,
      env: {
        ...process.env,
        OPENFSN_OFSL_OUTPUT_LAYOUT: environment.OPENFSN_OFSL_OUTPUT_LAYOUT,
      },
    });
  }
  throw new Error('不支持的 Generator CLI 测试选择');
}

function makeTestRoot() {
  const testRoot = mkdtempSync(resolve(ownedTempRoot, 'case-'));
  assertOwnedTestDirectory(testRoot, ownedTempRoot, 'case-');
  return testRoot;
}

function createOutputRoot(testRoot, name) {
  const outputRoot = resolve(testRoot, name);
  mkdirSync(outputRoot, { recursive: true });
  return outputRoot;
}

function removeTestRoot(testRoot) {
  const realTestRoot = assertOwnedTestDirectory(testRoot, ownedTempRoot, 'case-');
  rmSync(realTestRoot, { recursive: true });
}

function snapshotRawBytes(root) {
  const files = new Map();
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      assert.equal(entry.isSymbolicLink(), false, `测试输出不得包含链接：${path}`);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.set(relative(root, path).split(sep).join('/'), readFileSync(path));
      else assert.fail(`测试输出包含非普通文件：${path}`);
    }
  };
  if (existsSync(root)) visit(root);
  return files;
}

function comparableSnapshot(snapshot, outputRoot, layout) {
  const generatedPath = relative(outputRoot, layout.paths.generated).split(sep).join('/');
  const configuredGenerated = layout.config.directories.build.generated.replaceAll('\\', '/');
  assert.ok(generatedPath !== '' && generatedPath !== '..' && !generatedPath.startsWith('../')
    && !isAbsolute(generatedPath), '生成目录必须在输出根内');
  assert.ok(generatedPath.endsWith(`/${configuredGenerated}`), '生成目录必须属于所解析的构建槽');
  const cachePrefix = generatedPath.slice(0, -configuredGenerated.length);
  const generatedPrefix = `${generatedPath}/`;
  const files = new Map();
  let generatedCount = 0;
  for (const [path, bytes] of snapshot) {
    const generated = path.startsWith(generatedPrefix);
    const key = generated ? `cache/${path.slice(cachePrefix.length)}` : `other/${path}`;
    assert.equal(files.has(key), false, `规范化后的输出路径冲突：${key}`);
    files.set(key, bytes);
    if (generated) generatedCount += 1;
  }
  assert.ok(generatedCount > 0, '解析出的生成目录必须包含产物');
  return files;
}

function assertSnapshotsEqual(actual, expected, message) {
  const actualPaths = [...actual.keys()].sort();
  const expectedPaths = [...expected.keys()].sort();
  assert.equal(actualPaths.length, expectedPaths.length, `${message}：文件数量不同`);
  for (const [index, path] of expectedPaths.entries()) {
    assert.equal(actualPaths[index], path, `${message}：文件路径不同`);
    const actualBytes = actual.get(path);
    const expectedBytes = expected.get(path);
    assert.equal(actualBytes.length, expectedBytes.length, `${message}：文件字节数不同：${path}`);
    assert.ok(actualBytes.equals(expectedBytes), `${message}：文件字节不同：${path}`);
  }
}

function mergeSnapshots(snapshots) {
  const merged = new Map();
  for (const snapshot of snapshots) {
    for (const [path, bytes] of snapshot) {
      if (merged.has(path)) {
        assert.ok(bytes.equals(merged.get(path)), `逐模块输出的共享文件 bytes 不一致：${path}`);
      } else {
        merged.set(path, bytes);
      }
    }
  }
  return merged;
}

function formatProcessResult(result) {
  return `exit=${result.status} error=${result.error?.message ?? ''}\n${result.stdout}\n${result.stderr}`;
}

function ensureOwnedTempRoot() {
  const repositoryTempRoot = resolve(repoRoot, 'temp');
  if (!existsSync(repositoryTempRoot)) mkdirSync(repositoryTempRoot);
  assertOwnedTestDirectory(repositoryTempRoot, repoRoot, 'temp');
  if (!existsSync(ownedTempRoot)) mkdirSync(ownedTempRoot);
  assertOwnedTestDirectory(ownedTempRoot, repositoryTempRoot, 'generator-modules-selection-20261012');
  const readmePath = resolve(ownedTempRoot, 'README.md');
  const readme = '# Generator 模块选择测试临时目录\n\n归属：OFSL Generator `--modules` 子任务。\n用途：保存本文件测试使用的隔离输出目录；RED/GREEN 日志由执行方单独保留。\n限制：不保存候选 Source、release 收据或共享 preflight 数据。\n';
  try {
    writeFileSync(readmePath, readme, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

function assertOwnedTestDirectory(path, parentPath, prefix) {
  const metadata = lstatSync(path);
  assert.equal(metadata.isSymbolicLink(), false, `测试临时目录不得是链接：${path}`);
  assert.equal(metadata.isDirectory(), true, `测试临时路径必须是普通目录：${path}`);
  const realParent = realpathSync(parentPath);
  const realPath = realpathSync(path);
  const relation = relative(realParent, realPath);
  assert.ok(relation !== '' && !isAbsolute(relation) && relation !== '..'
    && !relation.startsWith(`..${sep}`) && !relation.includes(sep) && relation.startsWith(prefix),
  `测试临时目录必须是授权父目录下的本任务直接子目录：${realPath}`);
  return realPath;
}
