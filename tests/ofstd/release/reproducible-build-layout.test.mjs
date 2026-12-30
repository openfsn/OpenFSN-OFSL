import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import { collectSnapshot, collectWasmExportSurface } from './check-reproducible-build.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';

import {
  HASH_A,
  REPO_ROOT,
  REPRO_ROOT,
  REQUIRED_SNAPSHOT_SCOPE,
  RUN_ROOT,
  SANDBOX_ROOT,
  compareLaneSnapshots,
  createRunId,
  inspectDirectory,
  lane,
  layoutInspector,
  normalizeLayoutPath,
  snapshot,
  validateRunLayout,
  validateReproducibleBuild,
  validRequest,
} from './reproducible-build-test-fixtures.mjs';

function writeFixture(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

function fixtureTgz(name, version, dependencies = {}) {
  const body = Buffer.from(`${JSON.stringify({ name, version, dependencies })}\n`);
  const header = Buffer.alloc(512);
  header.write('package/package.json');
  header.write('0000644\0', 100, 'ascii');
  header.write('0000000\0', 108, 'ascii');
  header.write('0000000\0', 116, 'ascii');
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  header.write('00000000000\0', 136, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = 48;
  header.write('ustar\0', 257, 'ascii');
  header.write(`${[...header].reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return gzipSync(Buffer.concat([header, body, Buffer.alloc((512 - body.length % 512) % 512), Buffer.alloc(1024)]));
}

function physicalFixture(t) {
  const root = mkdtempSync(resolve(process.cwd(), 'temp', 'repro-layout-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFixture(resolve(root, 'README.md'), '本目录由可重复构建布局测试创建。\n');
  const lanes = ['a', 'b'].map((id) => {
    const sourceRoot = resolve(root, id, 'source');
    for (const path of ['openfsn.package.json', 'ofsl/registry/modules.json', 'packages/ofsl-runtime/package.json',
      'packages/ofsl-consumer-kit/package.json', 'packages/codegen-kit/package.json']) {
      mkdirSync(dirname(resolve(sourceRoot, path)), { recursive: true });
      copyFileSync(resolve(process.cwd(), path), resolve(sourceRoot, path));
    }
    const outputRoot = resolve(sourceRoot, 'temp', 'output');
    mkdirSync(outputRoot, { recursive: true });
    const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: outputRoot, mode: 'release', candidateId: 'repro-fixture' });
    const packagePlan = loadOfslPackagePlan({ rootDir: sourceRoot, config: layout.config });
    for (const unit of ['foundation', 'numeric']) {
      for (const category of ['ir', 'idl']) writeFixture(resolve(sourceRoot, 'ofsl', category, unit, `${unit}.json`), '{}\n');
      writeFixture(resolve(layout.paths.generated, 'wasm', unit, `${unit}.js`), 'glue\n');
      writeFixture(resolve(layout.paths.generated, 'wasm', unit, `${unit}.wasm`), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
      writeFixture(resolve(layout.paths.generated, 'wasm', unit, 'exports.cmake'), 'set(EXPORTS)\n');
      for (const category of ['ts', 'cpp_sdk']) writeFixture(resolve(layout.paths.generated, category, unit, 'file.h'), 'value\n');
      writeFixture(resolve(layout.paths.sdk, 'modules', 'ofstd', 'modules', unit, 'entry.js'), 'sdk\n');
    }
    writeFixture(resolve(outputRoot, 'cpp/c_api/ofsn_foundation.h'), 'header\n');
    writeFixture(resolve(sourceRoot, 'cpp/runtime/ofsn_runtime.h'), 'runtime\n');
    for (const [path, value] of [
      ['manifest.json', { generatedAt: id, files: [{ path: 'consumer/consumer-manifest.json', sha256: id }] }],
      ['consumer/consumer-manifest.json', { generatedAt: id, assets: [{ path: 'manifest.json', sha256: id }] }],
      ['consumer/native-assets.json', { generatedAt: id }],
    ]) writeFixture(resolve(layout.paths.sdk, 'modules', 'ofstd', path), `${JSON.stringify(value)}\n`);
    const codegenVersion = JSON.parse(readFileSync(resolve(sourceRoot, 'packages/codegen-kit/package.json'), 'utf8')).version;
    for (const [name, version] of [['@openfsn/codegen-kit', codegenVersion], ['@openfsn/ofsl-runtime', '2.8.1'],
      ['@openfsn/ofsl-consumer-kit', '2.8.1'], ['@openfsn/ofstd', '2.8.2']]) {
      const dependencies = name === '@openfsn/codegen-kit'
        ? JSON.parse(readFileSync(resolve(sourceRoot, 'packages/codegen-kit/package.json'), 'utf8')).dependencies
        : ofslNpmDependencies(packagePlan, findOfslPackage(packagePlan, name));
      writeFixture(resolve(layout.paths.packages, `${name.replace(/^@/u, '').replace('/', '-')}-${version}.tgz`), fixtureTgz(name, version, dependencies));
    }
    return { sourceRoot, outputRoot, layout, packagePlan };
  });
  return lanes;
}

test('物理版本布局按各自输出根和独立包身份采集并比较', (t) => {
  const [a, b] = physicalFixture(t);
  const options = (lane) => ({ layout: lane.layout, packagePlan: lane.packagePlan, releaseUnits: ['foundation', 'numeric'] });
  const left = collectSnapshot(a.sourceRoot, options(a));
  const right = collectSnapshot(b.sourceRoot, options(b));
  assert.deepEqual(left.reasons, []);
  assert.deepEqual(right.reasons, []);
  assert.equal(compareLaneSnapshots(left.snapshot, right.snapshot, { requiredUnits: ['foundation', 'numeric'] }).status, 'GO');
  assert.deepEqual(collectWasmExportSurface(a.sourceRoot, options(a)).reasons, []);

  writeFixture(resolve(a.sourceRoot, 'dist/sdk/manifest.json'), '旧路径污染');
  assert.equal(compareLaneSnapshots(collectSnapshot(a.sourceRoot, options(a)).snapshot, right.snapshot, { requiredUnits: ['foundation', 'numeric'] }).status, 'GO');
  const manifestPath = resolve(b.layout.paths.sdk, 'modules', 'ofstd', 'consumer', 'native-assets.json');
  writeFileSync(manifestPath, JSON.stringify({ generatedAt: 'b', version: '9.9.9' }));
  assert.equal(compareLaneSnapshots(left.snapshot, collectSnapshot(b.sourceRoot, options(b)).snapshot, { requiredUnits: ['foundation', 'numeric'] }).status, 'NO-GO');
  const runtime = resolve(b.layout.paths.packages, 'openfsn-ofsl-runtime-2.8.1.tgz');
  rmSync(runtime);
  assert.match(collectSnapshot(b.sourceRoot, options(b)).reasons.join(' '), /runtime|缺少/u);
  writeFixture(runtime, fixtureTgz('@openfsn/ofsl-runtime', '2.8.2'));
  assert.match(collectSnapshot(b.sourceRoot, options(b)).reasons.join(' '), /runtime|身份|版本/u);
});

test('物理快照拒绝缺失或多余 unit、原始 tgz 差异、外链和实际 WASM 导出差异', (t) => {
  const [a, b] = physicalFixture(t);
  const options = (lane) => ({ layout: lane.layout, packagePlan: lane.packagePlan, releaseUnits: ['foundation', 'numeric'] });
  const baseline = collectSnapshot(a.sourceRoot, options(a)).snapshot;
  const readB = () => collectSnapshot(b.sourceRoot, options(b));
  const tsNumeric = resolve(b.layout.paths.generated, 'ts', 'numeric');
  rmSync(tsNumeric, { recursive: true });
  assert.match(readB().reasons.join(' '), /numeric|缺少/u);
  writeFixture(resolve(tsNumeric, 'file.h'), 'value\n');
  const extra = resolve(b.layout.paths.generated, 'ts', 'unexpected');
  writeFixture(resolve(extra, 'file.h'), 'extra\n');
  assert.match(readB().reasons.join(' '), /unexpected|多出/u);
  rmSync(extra, { recursive: true });

  const archive = resolve(b.layout.paths.packages, 'openfsn-ofstd-2.8.2.tgz');
  const bytes = readFileSync(archive);
  const changed = Buffer.from(bytes);
  changed[4] ^= 1;
  writeFileSync(archive, changed);
  const changedTgz = readB();
  assert.deepEqual(changedTgz.reasons, []);
  assert.equal(compareLaneSnapshots(baseline, changedTgz.snapshot, { requiredUnits: ['foundation', 'numeric'] }).status, 'NO-GO');
  writeFileSync(archive, bytes);

  const wasmExports = resolve(b.layout.paths.generated, 'wasm', 'numeric', 'exports.cmake');
  writeFileSync(wasmExports, 'set(EXPORTS "_ofsn_unexpected")\n');
  assert.match(collectWasmExportSurface(b.sourceRoot, options(b)).reasons.join(' '), /不一致|unexpected/u);
  writeFileSync(wasmExports, 'set(EXPORTS)\n');
  const outside = resolve(dirname(b.sourceRoot), 'external');
  mkdirSync(outside);
  symlinkSync(outside, resolve(b.layout.paths.generated, 'ts', 'link'), 'junction');
  assert.match(readB().reasons.join(' '), /链接|link/u);
});

test('lane 输出根不得复用且命令不得省略布局', () => {
  const a = lane('lane-a', `${SANDBOX_ROOT}/lane-a`);
  const b = lane('lane-b', `${SANDBOX_ROOT}/lane-b`);
  b.outputRoot = a.outputRoot;
  assert.equal(validateReproducibleBuild(validRequest({ lanes: [a, b] })).status, 'NO-GO');
  const omitted = lane('lane-a', `${SANDBOX_ROOT}/lane-a`);
  const index = omitted.commands[0].args.indexOf('--output-root');
  omitted.commands[0].args.splice(index, 2);
  omitted.buildArgs = omitted.commands.flatMap((command) => [command.command, ...command.args]);
  assert.equal(validateReproducibleBuild(validRequest({ lanes: [omitted, lane('lane-b', `${SANDBOX_ROOT}/lane-b`)] })).status, 'NO-GO');
});
test('旧 repro/lane-a 存在时，新的唯一 runRoot 仍可通过布局校验', () => {
  const result = validateRunLayout({
    repoRoot: REPO_ROOT,
    reproRoot: REPRO_ROOT,
    runRoot: RUN_ROOT,
    inspectPath: layoutInspector({
      [REPRO_ROOT]: { exists: true, isDirectory: true },
      [`${REPRO_ROOT}/lane-a`]: { exists: true, isDirectory: true },
    }),
  });

  assert.equal(result.status, 'GO');
  assert.deepEqual(result.lanePaths.map(normalizeLayoutPath), [
    normalizeLayoutPath(`${RUN_ROOT}/lane-a`),
    normalizeLayoutPath(`${RUN_ROOT}/lane-b`),
  ]);
});
test('本次 run 的 lane 已存在时必须 fail-closed', () => {
  const result = validateRunLayout({
    repoRoot: REPO_ROOT,
    reproRoot: REPRO_ROOT,
    runRoot: RUN_ROOT,
    inspectPath: layoutInspector({
      [REPRO_ROOT]: { exists: true, isDirectory: true },
      [`${RUN_ROOT}/lane-a`]: { exists: true, isDirectory: true },
    }),
  });

  assert.equal(result.status, 'NO-GO');
  assert.ok(result.reasons.some((reason) => /lane 已存在|lane/.test(reason)));

  for (const topology of [
    { exists: true, isDirectory: true, isSymbolicLink: true },
    { exists: true, isDirectory: true, isJunction: true },
    { exists: true, isDirectory: true, isReparsePoint: true },
  ]) {
    const linkedLane = validateRunLayout({
      repoRoot: REPO_ROOT,
      reproRoot: REPRO_ROOT,
      runRoot: RUN_ROOT,
      inspectPath: layoutInspector({ [`${RUN_ROOT}/lane-a`]: topology }),
    });

    assert.equal(linkedLane.status, 'NO-GO');
    assert.ok(linkedLane.reasons.some((reason) => /lane|链接|reparse/.test(reason)));
  }
});

test('runRoot 的 symlink、Junction、reparse 或越界路径必须 fail-closed', () => {
  for (const topology of [
    { exists: true, isDirectory: true, isSymbolicLink: true },
    { exists: true, isDirectory: true, isJunction: true },
    { exists: true, isDirectory: true, isReparsePoint: true },
  ]) {
    const result = validateRunLayout({
      repoRoot: REPO_ROOT,
      reproRoot: REPRO_ROOT,
      runRoot: RUN_ROOT,
      inspectPath: layoutInspector({ [RUN_ROOT]: topology }),
    });

    assert.equal(result.status, 'NO-GO');
    assert.ok(result.reasons.some((reason) => /链接|reparse|runRoot/.test(reason)));
  }

  for (const runRoot of [
    'D:/repo/temp/ofstd-release/1.0.0/other/run-aaaaaaaaaaaa-1700000000000',
    'D:/sibling/run-aaaaaaaaaaaa-1700000000000',
    `${REPRO_ROOT}/../run-aaaaaaaaaaaa-1700000000000`,
  ]) {
    const result = validateRunLayout({
      repoRoot: REPO_ROOT,
      reproRoot: REPRO_ROOT,
      runRoot,
      inspectPath: layoutInspector(),
    });

    assert.equal(result.status, 'NO-GO', runRoot);
    assert.ok(result.reasons.some((reason) => /越出|位于|runRoot|边界/.test(reason)), runRoot);
  }

  for (const laneId of [REPO_ROOT, 'D:/sibling']) {
    const result = validateRunLayout({
      repoRoot: REPO_ROOT,
      reproRoot: REPRO_ROOT,
      runRoot: RUN_ROOT,
      laneIds: [laneId, 'lane-b'],
      inspectPath: layoutInspector(),
    });

    assert.equal(result.status, 'NO-GO', laneId);
    assert.ok(result.reasons.some((reason) => /lane|越出|安全名称/.test(reason)), laneId);
  }
});

test('run id 只接受固定安全格式并拒绝路径穿越', () => {
  assert.equal(createRunId({ commit: 'b'.repeat(40), timestamp: 1700000000000 }), 'run-bbbbbbbbbbbb-1700000000000');
  assert.throws(() => createRunId({ commit: '../outside', timestamp: 1700000000000 }), /commit|run id|安全/);
  assert.throws(() => createRunId({ commit: 'b'.repeat(40), timestamp: '1700000000000' }), /timestamp|时间/);
});

test('两个独立 clean sandbox、完整 snapshot 且路径和 SHA 一致时 GO', () => {
  const result = validateReproducibleBuild(validRequest());

  assert.equal(result.status, 'GO');
  assert.deepEqual(result.laneIds, ['lane-a', 'lane-b']);
  assert.deepEqual(result.snapshot.paths, [
    ...REQUIRED_SNAPSHOT_SCOPE.map((scope, index) => `snapshot/${scope}/file-${index}.bin`),
  ]);
});

test('sandbox 不得等于 repo root、sandbox root 或 repo sibling', () => {
  for (const sandboxPath of [REPO_ROOT, SANDBOX_ROOT, 'D:/sibling']) {
    const result = validateReproducibleBuild(validRequest({
      lanes: [
        lane('lane-a', sandboxPath),
        lane('lane-b', `${SANDBOX_ROOT}/lane-b`),
      ],
    }));

    assert.equal(result.status, 'NO-GO', sandboxPath);
    assert.ok(result.reasons.some((reason) => /sandbox|边界|repo/i.test(reason)), sandboxPath);
  }
});

test('两个 lane 不得复用同一个 sandbox 或互相嵌套', () => {
  for (const secondPath of [`${SANDBOX_ROOT}/lane-a`, `${SANDBOX_ROOT}/lane-a/nested`]) {
    const result = validateReproducibleBuild(validRequest({
      lanes: [
        lane('lane-a', `${SANDBOX_ROOT}/lane-a`),
        lane('lane-b', secondPath),
      ],
    }));

    assert.equal(result.status, 'NO-GO');
    assert.ok(result.reasons.some((reason) => /lane|sandbox|隔离/.test(reason)));
  }
});

test('Junction 或 symlink sandbox 必须拒绝', () => {
  for (const topology of [
    { isJunction: true },
    { isSymbolicLink: true },
    { realPath: 'D:/other-target' },
  ]) {
    const result = validateReproducibleBuild(validRequest({
      inspectPath: () => ({ ...inspectDirectory(), ...topology }),
    }));

    assert.equal(result.status, 'NO-GO');
    assert.ok(result.reasons.some((reason) => /Junction|symlink|链接|真实路径/.test(reason)));
  }
});
