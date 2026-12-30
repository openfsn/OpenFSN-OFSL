import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';

import { runTestProcess } from '../framework/run-test-process.mjs';

import {
  baselineSourcePaths,
  collectCurrentAbi,
} from '../../scripts/release/extract-baseline.mjs';
import { diffAgainst } from '../../scripts/release/diff-baseline.mjs';
import {
  createOfslOutputLayoutEnvironment,
  resolveOfslLayoutPath,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveReleaseOutputLayout } from '../../scripts/release/lib/ofsl-release-layout.mjs';
import { normalizeWasmExportName, repoRoot, sortKeysDeep } from '../../scripts/release/lib/release-utils.mjs';
import { ofstdReleaseUnits } from '../../scripts/release/module-profiles.mjs';
import { createWasmFunctionExports } from './wasmFixtures.mjs';

const fixtureRoot = resolve(repoRoot, 'temp/release-baseline-layout-fix');
const fixtureRoots = new Set();
const profiles = [
  { moduleName: 'foundation', against: '0.8.0' },
  { moduleName: 'crypto', against: '0.1.0' },
  { moduleName: 'filesystem', against: 'none' },
  { moduleName: 'logger', against: 'none' },
];

test.after(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
});

test.before(() => {
  mkdirSync(fixtureRoot, { recursive: true });
  const readmePath = resolve(fixtureRoot, 'README.md');
  if (!existsSync(readmePath)) {
    try {
      writeFileSync(readmePath, '本目录由 baselineOutputLayout.test.mjs 独占使用，测试结束后清理其自建子目录。\n', {
        encoding: 'utf8',
        flag: 'wx',
      });
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
  }
});

function createFixture(profile, outputTarget = 'web') {
  const root = mkdtempSync(resolve(fixtureRoot, `${profile}-${process.pid}-`));
  fixtureRoots.add(root);
  writeFileSync(resolve(root, 'README.md'), '本目录由 baselineOutputLayout.test.mjs 独占，测试结束后清理。\n', {
    encoding: 'utf8',
    flag: 'wx',
  });
  const outputRoot = resolve(root, 'output');
  mkdirSync(outputRoot);
  const candidateId = `ofsl-v2-${randomUUID()}`;
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: outputRoot,
    mode: 'release',
    candidateId,
    outputTarget,
  });
  return { candidateId, layout, outputRoot, root };
}

function writeLayoutArtifact(layout, logicalPath, contents) {
  const path = resolveOfslLayoutPath(layout, logicalPath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents, { flag: 'wx' });
}

function writeWasmInputs(layout, moduleName) {
  const { wasmExports, wasmBinaries } = baselineSourcePaths(moduleName);
  const exportPaths = Array.isArray(wasmExports) ? wasmExports : [wasmExports];
  const binaryPaths = Array.isArray(wasmBinaries) ? wasmBinaries : [wasmBinaries];
  assert.equal(exportPaths.length, binaryPaths.length);
  const nonce = randomUUID().replaceAll('-', '_');
  const expected = [];
  exportPaths.forEach((exportPath, index) => {
    const unit = exportPath.split('/')[2];
    const exportName = `_ofsn_${unit}_layout_probe_${nonce}`;
    assert.equal(
      resolveOfslLayoutPath(layout, exportPath),
      resolve(layout.paths.generated, 'wasm', unit, 'exports.cmake'),
    );
    assert.equal(
      resolveOfslLayoutPath(layout, binaryPaths[index]),
      resolve(layout.paths.generated, 'wasm', unit, `${unit}.wasm`),
    );
    writeLayoutArtifact(layout, exportPath, `set(OFSL_WASM_EXPORTS "${exportName}")\n`);
    writeLayoutArtifact(layout, binaryPaths[index], createWasmFunctionExports([exportName]));
    expected.push(`ofsn_${unit}_layout_probe_${nonce}`);
  });
  return { expected, exportPaths };
}

for (const { moduleName, against } of profiles) {
  test(`baseline collector 与 diff 按 release layout 读取 ${moduleName} profile 的候选 WASM`, () => {
    const { layout } = createFixture(moduleName);
    const { expected, exportPaths } = writeWasmInputs(layout, moduleName);
    const abi = collectCurrentAbi({ moduleName, layout });
    const capiHeaders = baselineSourcePaths(moduleName).capiHeaders;

    assert.deepEqual(abi.wasmExports.exports, expected);
    assert.equal(abi.wasmExports.source, exportPaths.join(','), 'receipt 来源路径仍保持 baselineSourcePaths 逻辑路径');
    assert.equal(abi.capiSymbols.header, capiHeaders.join(','), 'C API 输入仍以 Source 为权威');
    assert.ok(abi.capiSymbols.symbols.length > 0, 'C API 符号仍须从 Source 解析');

    const diff = diffAgainst(against, { moduleName, layout });
    assert.equal(diff.againstVersion, against);
    assert.ok(Array.isArray(diff.findings), 'diff 必须返回结构化 findings');
    if (against !== 'none') {
      const baselineExports = JSON.parse(readFileSync(
        resolve(repoRoot, 'baseline/abi', against, moduleName, 'wasm_exports.json'),
        'utf8',
      )).exports
        .map(normalizeWasmExportName)
        .filter((name) => name.startsWith('ofsn_'));
      const expectedMessage = expected.length < baselineExports.length
        ? `abi.wasm_exports: 条目数从 ${baselineExports.length} 减少到 ${expected.length}（非 add-only）`
        : 'abi.wasm_exports: 第 1 项被修改或重排（非 add-only）';
      assert.ok(diff.findings.some(({ code, message }) => (
        code === 'ABI_BREAKING_CHANGE' && message === expectedMessage
      )), `合成候选 WASM 应产生预期的历史 baseline diff：${expectedMessage}`);
    }
  });
}

test('未传 layout 时仍通过 legacy Source dist/wasm 路径读取', () => {
  const checkedPaths = [];
  const abi = collectCurrentAbi({
    moduleName: 'logger',
    fileExistsFn: (path) => {
      checkedPaths.push(path);
      return true;
    },
    readTextFn: (path) => path.endsWith('exports.cmake') ? '"_ofsn_logger_legacy_probe"' : '',
    readBinaryFn: () => createWasmFunctionExports(['ofsn_logger_legacy_probe']),
  });

  assert.ok(checkedPaths.includes('dist/wasm/logger/exports.cmake'));
  assert.equal(abi.wasmExports.source, 'dist/wasm/logger/exports.cmake');
  assert.deepEqual(abi.wasmExports.exports, ['ofsn_logger_legacy_probe']);
});

test('release layout 继续拒绝错误 outputRoot 和 candidateId', () => {
  const { candidateId, layout, outputRoot, root } = createFixture('layout-binding');
  const environment = createOfslOutputLayoutEnvironment(layout, {});
  const args = ['--mode', 'release', '--candidate-id', candidateId];

  assert.throws(() => resolveReleaseOutputLayout({
    sourceRoot: repoRoot,
    outputRoot: resolve(root, 'wrong-output'),
    args,
    environment,
  }), /OFSL CLI outputBaseRoot 与输出布局绑定不一致/u);
  assert.throws(() => resolveReleaseOutputLayout({
    sourceRoot: repoRoot,
    outputRoot,
    args: ['--mode', 'release', '--candidate-id', `ofsl-v2-${randomUUID()}`],
    environment,
  }), /OFSL CLI candidateId 与输出布局绑定不一致/u);
});

test('OFSTD 布局输入覆盖完整 composition units', () => {
  assert.deepEqual(
    baselineSourcePaths('foundation').wasmExports,
    ofstdReleaseUnits().map((unit) => `dist/wasm/${unit}/exports.cmake`),
  );
});

test('当前 V2 逐契约单元读取自身 IDL、C ABI 和布局中的实际 WASM', async () => {
  const current = await import('../../scripts/release/extract-baseline.mjs');
  assert.equal(typeof current.collectCurrentV2Unit, 'function', 'V2 必须有逐单元采集入口');
  const { layout } = createFixture('v2-units');
  writeWasmInputs(layout, 'foundation');
  const foundation = current.collectCurrentV2Unit({ unit: 'foundation', layout });
  const numeric = current.collectCurrentV2Unit({ unit: 'numeric', layout });
  assert.equal(foundation.idl.module, 'foundation');
  assert.equal(numeric.idl.module, 'numeric');
  assert.equal(foundation.capiSymbols.module, 'foundation');
  assert.equal(numeric.capiSymbols.module, 'numeric');
  assert.equal(numeric.wasmExports.source, 'dist/wasm/numeric/exports.cmake');
  assert.equal(numeric.wasmExports.exports.length, 1);
  assert.match(numeric.wasmExports.exports[0], /^ofsn_numeric_layout_probe_/u);
});

test('当前 V2 Native 读取独立 Web 候选的实际 WASM，并拒绝本轨或错版本', async () => {
  const { collectCurrentV2Unit } = await import('../../scripts/release/extract-baseline.mjs');
  const { layout: wasmLayout } = createFixture('v2-web');
  const { expected } = writeWasmInputs(wasmLayout, 'logger');
  for (const target of ['windows-x64', 'linux-x64']) {
    const { layout } = createFixture(`v2-${target}`, target);
    writeWasmInputs(layout, 'logger');
    const options = { unit: 'logger', layout };
    assert.throws(() => collectCurrentV2Unit(options), /显式.*Web/u);
    assert.throws(() => collectCurrentV2Unit({ ...options, wasmLayout: layout }), /Web/u);
    assert.throws(() => collectCurrentV2Unit({
      ...options, wasmLayout: { ...wasmLayout.paths, version: '2.8.1' },
    }), /Source.*版本/u);
    assert.deepEqual(collectCurrentV2Unit({ ...options, wasmLayout }).wasmExports.exports, expected);
  }
});

test('当前 V2 快照真实读回隔离 Git S，并拒绝记录与快照协同篡改', async (t) => {
  const baseline = await import('../../scripts/release/lib/release-baseline.mjs');
  assert.equal(typeof baseline.createCurrentV2BaselineSnapshot, 'function');
  const base = resolve(repoRoot, 'temp/current-v2-baseline-1103', `fixture-${process.pid}-${randomUUID().slice(0, 8)}`);
  const root = resolve(base, 'source');
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(root, { recursive: true });
  for (const entry of [
    'openfsn.package.json', 'package.json', '.gitignore', '.gitattributes',
    'ofsl', 'cpp', 'cmake', 'packages/ofsl-runtime/package.json', 'packages/ofsl-consumer-kit/package.json',
  ]) {
    cpSync(resolve(repoRoot, entry), resolve(root, entry), { recursive: true });
  }
  const writeJson = (path, value) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`, 'utf8');
  };
  writeFileSync(resolve(base, 'README.md'), '合成 Git fixture：虚构 9.9.9 与 9.9.8 身份，不是发布或授权证据。\n', 'utf8');
  const configPath = resolve(root, 'openfsn.package.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.version = '9.9.9';
  writeJson(configPath, config);
  const schemaPath = 'ofsl/schema/release-baseline-record.v2.schema.json';
  writeFileSync(resolve(root, schemaPath), readFileSync(resolve(repoRoot, schemaPath)));
  writeJson(resolve(root, 'baseline/release/9.9.8/logger/baseline-record.json'), {
    kind: 'immutable-baseline', releaseVersion: '9.9.8', profile: 'logger', units: ['logger'],
  });
  // v2.20 拆分后 ofsl/ 与 cpp/ 文件数大幅增加，Windows 并发负载下 git add/commit 需放宽超时以避免误杀。
  const runFixtureGit = (gitArgs) => {
    const res = runTestProcess('git', gitArgs, {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 1024 * 1024,
    });
    assert.equal(res.error, undefined, `git ${gitArgs[0]} 执行失败：${res.error?.message}`);
    assert.equal(res.status, 0, `git ${gitArgs[0]} 退出码异常(${res.status})：${res.stderr ?? ''}`);
  };
  runFixtureGit(['init']);
  runFixtureGit(['add', '-A']);
  runFixtureGit(['-c', 'user.name=OFSL Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture: synthetic baseline input']);
  const outputRoot = resolve(root, 'temp', 'output');
  mkdirSync(outputRoot, { recursive: true });
  const layout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: outputRoot, mode: 'release', candidateId: 'fixture-baseline', outputTarget: 'web' });
  writeLayoutArtifact(layout, 'dist/wasm/logger/exports.cmake', 'set(OFSL_WASM_EXPORTS "_ofsn_fixture_call")\n');
  writeLayoutArtifact(layout, 'dist/wasm/logger/logger.wasm', createWasmFunctionExports(['ofsn_fixture_call']));
  const options = { version: '9.9.9', profile: 'logger', against: '9.9.8', layout, rootDir: root };
  const snapshot = baseline.createCurrentV2BaselineSnapshot(options);
  assert.equal(snapshot.status, 'SNAPSHOT');
  const context = baseline.resolveCurrentV2BaselineContext(options);
  assert.equal(baseline.inspectCurrentV2BaselineSnapshot(context).status, 'SNAPSHOT');
  assert.equal(baseline.readbackCurrentV2Baseline(options).status, 'NO-GO', '无正式历史归档不能签发 GO');
  const idlPath = resolve(outputRoot, snapshot.record.files.logger.idl.path);
  const tampered = JSON.parse(readFileSync(idlPath, 'utf8'));
  tampered.namespace = 'fixture.coordinated.tamper';
  writeJson(idlPath, tampered);
  const bytes = readFileSync(idlPath);
  snapshot.record.files.logger.idl.sha256 = createHash('sha256').update(bytes).digest('hex');
  snapshot.record.files.logger.idl.sizeBytes = bytes.length;
  writeJson(resolve(outputRoot, snapshot.recordPath), snapshot.record);
  const readback = baseline.inspectCurrentV2BaselineSnapshot(context);
  assert.equal(readback.status, 'NO-GO');
  assert.match(readback.reasons.join('\n'), /重采集/u);
});
