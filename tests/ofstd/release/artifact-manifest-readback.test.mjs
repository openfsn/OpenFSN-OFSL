import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, resolve } from 'node:path';
import test from 'node:test';

import {
  validateArtifactManifestReadback,
  validateFinalCandidateReadback,
  validateReceiptReferences,
} from './check-artifact-readback.mjs';
import {
  collectToolVersions,
  probeVersionCandidates,
  REQUIRED_TOOL_VERSION_KEYS,
  digestSourcePath,
  validateToolVersions,
} from '../../../scripts/release/lib/tool-versions.mjs';
import { expectedArtifacts } from '../../../scripts/release/lib/ofstd-artifacts.mjs';
import { loadSchema, sha256OfCanonicalJson, validateAgainstSchema } from '../../../scripts/release/lib/release-utils.mjs';
import { createFinalGreen } from '../../migration/v2/finalCandidateDecision.mjs';
import { createFinalCandidateRawBinding, FINAL_CANDIDATE_RAW_GATE_NAME, FINAL_CANDIDATE_RAW_RECEIPT_PATH } from '../../../scripts/release/lib/candidate-release-gates.mjs';
import { writeFormalGateReceipt } from '../../../scripts/release/lib/formal-gate-receipt.mjs';

const SOURCE_COMMIT = 'a'.repeat(40);
const TOOL_VERSIONS = Object.fromEntries(REQUIRED_TOOL_VERSION_KEYS.map((key) => [key, {
  command: `test-${key}`,
  version: `1.0.0-${key}`,
  sourceDigest: 'b'.repeat(64),
  ...(key === 'emscripten' ? {
    path: 'C:/emsdk/emcc.exe',
    root: 'C:/emsdk',
    rootDigest: 'c'.repeat(64),
    emcc: { path: 'C:/emsdk/emcc.exe', version: '3.1.0', sourceDigest: 'd'.repeat(64) },
    emxx: { path: 'C:/emsdk/em++.exe', version: '3.1.0', sourceDigest: 'e'.repeat(64) },
    cmake: { path: 'C:/emsdk/Emscripten.cmake', sourceDigest: 'f'.repeat(64) },
  } : {}),
}]));

test('独立reader实际读取最终原字节sidecar且不写入封存输出', () => {
  withFinalReaderFixture(({ root, context, manifestPath, sidecarPath, finalReceiptPath }) => {
    const reportPath = resolve(root, 'reports/release/2.0.0/artifact-manifest-readback-receipt.json');
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, '封存前已有的合成报告\n');
    const before = [manifestPath, finalReceiptPath, sidecarPath, reportPath].map((path) => readFileSync(path));
    assert.deepEqual(validateFinalCandidateReadback(context), { status: 'GO', failures: [] });
    const script = `import { validateFinalCandidateReadback } from ${JSON.stringify(new URL('./check-artifact-readback.mjs', import.meta.url).href)};
      const result = validateFinalCandidateReadback(JSON.parse(process.argv[1]));
      console.log(JSON.stringify(result)); process.exitCode = result.status === 'GO' ? 0 : 1;`;
    const independent = spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(context)], {
      encoding: 'utf8', shell: false, timeout: 60000,
    });
    assert.equal(independent.status, 0, independent.stderr);
    assert.equal(JSON.parse(independent.stdout).status, 'GO');
    assert.deepEqual([manifestPath, finalReceiptPath, sidecarPath, reportPath].map((path) => readFileSync(path)), before);
    writeFileSync(manifestPath, Buffer.concat([before[0], Buffer.from('\n')]));
    const rejected = spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(context)], {
      encoding: 'utf8', shell: false, timeout: 60000,
    });
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.equal(JSON.parse(rejected.stdout).status, 'NO-GO');
    assert.deepEqual(readFileSync(reportPath), before[3]);
  });
});

test('独立reader拒绝缺sidecar、降级、错候选和替换final receipt', () => {
  withFinalReaderFixture(({ context, manifestPath, sidecarPath, finalReceiptPath }) => {
    const sidecar = readFileSync(sidecarPath);
    unlinkSync(sidecarPath);
    assert.equal(validateFinalCandidateReadback(context).status, 'NO-GO');
    writeFileSync(sidecarPath, sidecar);
    const bytes = readFileSync(manifestPath);
    const manifest = JSON.parse(bytes);
    manifest.status = 'cutover-applied';
    const { manifestDigest: _oldDigest, ...body } = manifest;
    manifest.manifestDigest = sha256OfCanonicalJson(body);
    writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.equal(validateFinalCandidateReadback(context).status, 'NO-GO');
    writeFileSync(manifestPath, bytes);
    assert.equal(validateFinalCandidateReadback({ ...context,
      layout: { paths: { ...context.layout.paths, candidateId: 'wrong-candidate' } } }).status, 'NO-GO');
    writeFileSync(finalReceiptPath, '{}\n');
    assert.equal(validateFinalCandidateReadback(context).status, 'NO-GO');
  });
});

function withFinalReaderFixture(run) {
  const parent = resolve('temp/plan0042-b4-final-raw-impl-20261015');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'reader-fixture-'));
  try {
    const digest = 'b'.repeat(64);
    const body = { status: 'cutover-applied', version: '2.0.0', releaseVersion: '2.0.0', candidateId: 'reader-unit-fixture',
      migrationRunId: digest, sourceCommit: SOURCE_COMMIT, sourceTreeDigest: digest, cutoverDigest: digest,
      manifestRevision: 5, previousManifestDigest: digest, dirtyState: { boundToCommit: true, sourceCommit: SOURCE_COMMIT },
      requiredProfiles: [{ profile: 'ofstd', contractUnits: ['foundation'] }], receiptCoverageDigestMap: { final: null },
      receipts: { finalReceipt: null } };
    const stages = ['candidate:preflight', 'emit:compiler', 'emit:generator', 'ci', 'aiaudit'];
    const result = createFinalGreen({ manifest: { ...body, manifestDigest: sha256OfCanonicalJson(body) },
      buildReport: { version: '2.0.0', status: 'passed', durationMs: 1, error: null, stages: stages.map((name) => ({ name, status: 'passed' })) },
      expectedStageNames: stages, artifactDigestMap: { 'dist/sdk/fixture.txt': digest } });
    const manifestPath = resolve(root, 'reports/migrations/v2/candidate-manifest.json');
    const finalReceiptPath = resolve(root, 'reports/migrations/v2/final-receipt.json');
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, `${JSON.stringify(result.manifest, null, 2)}\n`);
    writeFileSync(finalReceiptPath, `${JSON.stringify(result.receipt, null, 2)}\n`);
    const context = { rootDir: root, outputRoot: root, version: '2.0.0', expectedCommit: SOURCE_COMMIT,
      layout: { paths: { sourceRoot: root, outputBaseRoot: root, mode: 'release', candidateId: body.candidateId, sdk: resolve(root, 'sdk') } } };
    const sidecarPath = resolve(root, FINAL_CANDIDATE_RAW_RECEIPT_PATH);
    writeFormalGateReceipt({ receiptPath: sidecarPath, gateName: FINAL_CANDIDATE_RAW_GATE_NAME, commit: SOURCE_COMMIT,
      command: { argv: ['synthetic-final-raw-fixture'] }, exitCode: 0, sourceBinding: createFinalCandidateRawBinding(context) },
    { rootDir: root, exclusive: true });
    run({ root, context, manifestPath, sidecarPath, finalReceiptPath });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('artifact readback 必须重算 path/hash/size，并拒绝 extra/missing/symlink', () => {
  const rootDir = mkdtempSync(resolve('temp', 'artifact-readback-test-'));
  mkdirSync(resolve(rootDir, 'dist'), { recursive: true });
  writeFileSync(resolve(rootDir, 'dist', 'payload.bin'), 'payload', 'utf8');
  const expected = [{ path: 'dist/payload.bin', kind: 'package', module: 'ofstd', platform: 'any', arch: 'any' }];
  const good = validateArtifactManifestReadback({
    rootDir,
    sourceCommit: SOURCE_COMMIT,
    version: '1.0.0',
    legacyRootLayout: true,
    toolVersions: TOOL_VERSIONS,
    expectedArtifacts: expected,
    manifest: {
      version: '1.0.0',
      module: 'ofstd',
      gitCommit: SOURCE_COMMIT,
      toolVersions: TOOL_VERSIONS,
      artifacts: [{
        ...expected[0],
        sha256: 'invalid',
        sizeBytes: 1,
      }],
      sbom: [],
    },
  });
  assert.equal(good.status, 'NO-GO');
  assert.match(good.failures.join('\n'), /sha256|size/i);

  const correct = validateArtifactManifestReadback({
    rootDir,
    sourceCommit: SOURCE_COMMIT,
    version: '1.0.0',
    legacyRootLayout: true,
    toolVersions: TOOL_VERSIONS,
    expectedArtifacts: expected,
    manifest: {
      version: '1.0.0',
      module: 'ofstd',
      gitCommit: SOURCE_COMMIT,
      toolVersions: TOOL_VERSIONS,
      artifacts: [{
        ...expected[0],
        sha256: createHash('sha256').update('payload').digest('hex'),
        sizeBytes: 7,
      }],
      sbom: [],
    },
  });
  assert.equal(correct.status, 'GO');

  const symlink = validateArtifactManifestReadback({
    rootDir,
    sourceCommit: SOURCE_COMMIT,
    version: '1.0.0',
    legacyRootLayout: true,
    toolVersions: TOOL_VERSIONS,
    expectedArtifacts: expected,
    fileInfo: () => ({ exists: true, isFile: true, isSymbolicLink: true }),
    manifest: {
      version: '1.0.0',
      module: 'ofstd',
      gitCommit: SOURCE_COMMIT,
      toolVersions: TOOL_VERSIONS,
      artifacts: [{ ...expected[0], sha256: 'a'.repeat(64), sizeBytes: 7 }],
      sbom: [],
    },
  });
  assert.equal(symlink.status, 'NO-GO');
  assert.match(symlink.failures.join('\n'), /symlink/i);

  const missing = validateArtifactManifestReadback({
    rootDir,
    sourceCommit: SOURCE_COMMIT,
    version: '1.0.0',
    legacyRootLayout: true,
    toolVersions: TOOL_VERSIONS,
    expectedArtifacts: expected,
    manifest: { version: '1.0.0', module: 'ofstd', gitCommit: SOURCE_COMMIT, toolVersions: TOOL_VERSIONS, artifacts: [], sbom: [] },
  });
  assert.equal(missing.status, 'NO-GO');
  assert.match(missing.failures.join('\n'), /required|缺失/i);
});

test('toolVersions 必须完整且结构化；缺失或漂移必须 fail-closed', () => {
  const missing = { ...TOOL_VERSIONS };
  delete missing.emscripten;
  assert.match(validateToolVersions(missing).join('\n'), /emscripten|缺失/i);

  const drifted = structuredClone(TOOL_VERSIONS);
  drifted.cmake.version = 'different';
  assert.match(validateToolVersions(drifted, { expected: TOOL_VERSIONS }).join('\n'), /cmake|漂移|不一致/i);
});

test('collectToolVersions 在 Source 内外使用同一 ToolRoot 时必须保持原摘要和完整绑定', () => {
  const fixtureRoot = mkdtempSync(resolve('temp', 'tool-versions-layout-'));
  const sourceRoot = resolve(fixtureRoot, 'source');
  const isolatedSourceRoot = resolve(fixtureRoot, 'isolated');
  const toolRoot = resolve(sourceRoot, 'build', 'emsdk');
  const execPath = resolve(fixtureRoot, 'node.exe');
  const cmake = resolve(fixtureRoot, 'cmake.exe');
  const emcc = resolve(toolRoot, 'upstream', 'emscripten', 'emcc');
  const emxx = resolve(toolRoot, 'upstream', 'emscripten', 'em++');
  const write = (path, content) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  };
  try {
    write(resolve(fixtureRoot, 'README.md'), '本目录仅归本次工具路径测试所有，使用短夹具，不读取真实工具快照；测试结束只清理本目录。\n');
    for (const root of [sourceRoot, isolatedSourceRoot]) {
      write(resolve(root, 'packages/codegen-kit/package.json'), '{"version":"2.0.0"}\n');
      write(resolve(root, 'packages/ofsl-runtime/package.json'), '{"version":"2.0.0"}\n');
      write(resolve(root, 'scripts/compiler/compile-dsl.mjs'), 'export default 1;\n');
      write(resolve(root, 'scripts/generator/generate-from-idl.mjs'), 'export default 1;\n');
    }
    if (process.platform === 'win32') mkdirSync(resolve(sourceRoot, 'build', 'EmSdk'), { recursive: true });
    write(execPath, 'Node 工具夹具\n');
    write(cmake, 'CMake 工具夹具\n');
    write(emcc, 'emcc 工具夹具\n');
    write(emxx, 'em++ 工具夹具\n');
    write(resolve(toolRoot, 'upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake'), 'CMake 平台夹具\n');
    const output = new Map([[execPath, process.version], [cmake, 'cmake version 3.31.6'], [emcc, 'emcc 6.0.1'], [emxx, 'em++ 6.0.1']]);
    const spawn = (executable, args, options) => {
      assert.deepEqual(args, ['--version']);
      assert.equal(options.shell, false);
      assert.ok([sourceRoot, isolatedSourceRoot].includes(options.cwd));
      assert.ok(output.has(executable), `出现非夹具工具：${executable}`);
      return { status: 0, stdout: output.get(executable) };
    };
    const options = { env: { EMSDK: toolRoot, OFSL_CMAKE: cmake }, execPath, spawn };
    const nested = collectToolVersions({ ...options, rootDir: sourceRoot });
    const external = collectToolVersions({ ...options, rootDir: isolatedSourceRoot });
    assert.equal(external.emscripten.root, toolRoot);
    assert.equal(external.emscripten.rootDigest, digestSourcePath(sourceRoot, 'build/emsdk'));
    assert.deepEqual(validateToolVersions(external), []);
    assert.deepEqual(external, nested);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('工具 source digest 保持中文与大小写目录、原始文件字节和内部 Junction 的原摘要', () => {
  const fixtureRoot = mkdtempSync(resolve('temp', 'tool-source-bytes-'));
  const ordinary = resolve(fixtureRoot, 'ordinary');
  const aliasRoot = resolve(fixtureRoot, 'alias');
  const payload = Buffer.from([0, 255, 13, 10, 65]);
  try {
    writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录仅归工具 source 原摘要测试所有，使用短夹具；测试结束只清理本目录。\n');
    for (const root of [ordinary, aliasRoot]) {
      mkdirSync(resolve(root, 'MiXeD', '中文'), { recursive: true });
      writeFileSync(resolve(root, 'MiXeD', '中文', 'Payload.txt'), payload);
    }
    writeFileSync(resolve(ordinary, 'a.txt'), '甲\n');
    writeFileSync(resolve(ordinary, 'Z.txt'), '乙\r\n');
    assert.equal(digestSourcePath(fixtureRoot, 'ordinary'), '6d5aab6241326499432d6caa898aa77ac723b5d53671d2d2e52baa1188f10577');
    if (process.platform === 'win32') {
      assert.equal(digestSourcePath(fixtureRoot, 'ORDINARY'), '6d5aab6241326499432d6caa898aa77ac723b5d53671d2d2e52baa1188f10577');
    }
    symlinkSync(resolve(aliasRoot, 'MiXeD'), resolve(aliasRoot, 'Alias'), 'junction');
    assert.equal(lstatSync(resolve(aliasRoot, 'Alias')).isSymbolicLink(), true);
    assert.equal(digestSourcePath(fixtureRoot, 'alias'), '54c544958573adf5eba50280bc1008158bc1142b03d6a52c81084909444e7a78');
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('工具 source digest 分块边界与大二进制必须保持完整原始字节摘要', () => {
  const fixtureRoot = createChunkDigestFixture();
  const file = resolve(fixtureRoot, 'payload.bin');
  try {
    for (const size of [0, 1, 1048575, 1048576, 1048577, 32 * 1048576 + 37]) {
      const bytes = Buffer.alloc(size);
      for (let offset = 0; offset < size; offset++) bytes[offset] = offset % 251;
      writeFileSync(file, bytes);
      assert.equal(digestSourcePath(fixtureRoot, 'payload.bin'), sourceFileDigest(bytes), `size=${size}`);
    }
    const previous = digestSourcePath(fixtureRoot, 'payload.bin');
    const replacement = Buffer.alloc(32 * 1048576 + 37, 255);
    writeFileSync(file, replacement);
    assert.notEqual(digestSourcePath(fixtureRoot, 'payload.bin'), previous);
    assert.equal(digestSourcePath(fixtureRoot, 'payload.bin'), sourceFileDigest(replacement));
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('工具 source digest 短读必须累加完整字节且限制单次读取 buffer', (t) => {
  const fixtureRoot = createChunkDigestFixture();
  const bytes = Buffer.alloc(2 * 1048576 + 17, 173);
  writeFileSync(resolve(fixtureRoot, 'payload.bin'), bytes);
  const read = fs.readSync;
  let calls = 0;
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
    calls++;
    assert.ok(buffer.length <= 1048576);
    return read(fd, buffer, offset, Math.min(length, 65521), position);
  });
  syncBuiltinESMExports();
  try {
    assert.equal(digestSourcePath(fixtureRoot, 'payload.bin'), sourceFileDigest(bytes));
    assert.ok(calls > 2, '必须实际经过定量 FD 读取');
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('工具 source digest 读取中截断、增长、同尺寸变化和 I/O 异常必须拒绝并关闭 FD', (t) => {
  const fixtureRoot = createChunkDigestFixture();
  const file = resolve(fixtureRoot, 'payload.bin');
  const read = fs.readSync;
  try {
    for (const change of ['truncate', 'grow', 'same-size', 'io-error']) {
      writeFileSync(file, Buffer.alloc(2 * 1048576 + 17, 89));
      let capturedFd;
      let changed = false;
      t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => {
        capturedFd = fd;
        if (change === 'io-error') throw new Error('定向读取故障');
        const count = read(fd, buffer, offset, length, position);
        if (!changed) {
          changed = true;
          if (change === 'truncate') fs.truncateSync(file, 1);
          if (change === 'grow') fs.appendFileSync(file, Buffer.from([255]));
          if (change === 'same-size') {
            writeFileSync(file, Buffer.alloc(2 * 1048576 + 17, 91));
          }
        }
        return count;
      });
      syncBuiltinESMExports();
      assert.throws(() => digestSourcePath(fixtureRoot, 'payload.bin'), /读取期间变化|读取不完整|定向读取故障/);
      assert.ok(Number.isInteger(capturedFd));
      assert.throws(() => fs.fstatSync(capturedFd), { code: 'EBADF' });
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

function createChunkDigestFixture() {
  const parent = resolve('temp', 'p42-tool-digest-memory-development-20261014');
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(resolve(parent, 'fixture-'));
  writeFileSync(resolve(root, 'README.md'), '本目录仅归同步定量摘要回归测试所有；只使用真实磁盘夹具并在测试结束清理。\n');
  return root;
}

function sourceFileDigest(bytes) {
  const fileHash = createHash('sha256').update(bytes).digest('hex');
  return createHash('sha256').update(JSON.stringify([['', fileHash]])).digest('hex');
}

test('工具 source digest 只允许解析到同一受管 root 内的 symlink', () => {
  const fixtureRoot = mkdtempSync(resolve('temp', 'tool-source-symlink-'));
  const toolRoot = resolve(fixtureRoot, 'tool');
  const internal = resolve(toolRoot, 'real');
  const external = resolve(fixtureRoot, 'external');
  mkdirSync(internal, { recursive: true });
  mkdirSync(external, { recursive: true });
  writeFileSync(resolve(internal, 'payload.txt'), 'managed', 'utf8');
  writeFileSync(resolve(external, 'payload.txt'), 'external', 'utf8');
  try {
    symlinkSync(internal, resolve(toolRoot, 'internal'), 'junction');
    assert.match(digestSourcePath(fixtureRoot, 'tool'), /^[0-9a-f]{64}$/);
    symlinkSync(toolRoot, resolve(toolRoot, 'loop'), 'junction');
    assert.throws(() => digestSourcePath(fixtureRoot, 'tool'), /symlink 循环/);
    rmSync(resolve(toolRoot, 'loop'), { recursive: true, force: true });
    if (process.platform === 'win32') {
      symlinkSync(resolve(toolRoot, 'REAL'), resolve(internal, 'case-loop'), 'junction');
      assert.throws(() => digestSourcePath(fixtureRoot, 'tool'), /工具 source (?:symlink 循环|目录循环)/);
      rmSync(resolve(internal, 'case-loop'), { recursive: true, force: true });
    }
    symlinkSync(external, resolve(toolRoot, 'external'), 'junction');
    assert.throws(() => digestSourcePath(fixtureRoot, 'tool'), /symlink 越界/);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test('Emscripten launcher 不可重定位时仅回退同根 Python 脚本版本探测', () => {
  const calls = [];
  const selected = probeVersionCandidates([
    { command: 'emcc.exe --version', executable: 'emcc.exe', args: ['--version'], evidencePath: 'emcc.exe' },
    { command: 'python.exe -E emcc.py --version', executable: 'python.exe', args: ['-E', 'emcc.py', '--version'], evidencePath: 'emcc.py' },
  ], {
    root: 'fixture-root',
    env: { PATH: 'fixture-path' },
    spawn: (executable, args, options) => {
      calls.push({ executable, args, options });
      return executable === 'emcc.exe'
        ? { status: 1, stderr: 'embedded python missing' }
        : { status: 0, stdout: 'emcc 6.0.1 (managed)' };
    },
  });
  assert.equal(selected.version, '6.0.1');
  assert.equal(selected.evidencePath, 'emcc.py');
  assert.deepEqual(calls.map((call) => call.executable), ['emcc.exe', 'python.exe']);
  assert.equal(calls.every((call) => call.options.shell === false), true);
});

test('receipt readback 必须绑定 source S、canonical digest，并拒绝缺 platform/engine', () => {
  const result = validateReceiptReferences({
    sourceCommit: SOURCE_COMMIT,
    artifactManifestDigest: 'c'.repeat(64),
    native: { 'windows-x86_64': { commit: SOURCE_COMMIT, artifactManifestDigest: 'c'.repeat(64) } },
    wasm: {
      commit: 'd'.repeat(40),
      artifactManifestDigest: 'c'.repeat(64),
      browser: { chromium: { status: 'passed' } },
    },
    sdk: null,
    fresh: { commit: SOURCE_COMMIT, artifactManifestDigest: 'c'.repeat(64) },
    compatibility: { candidateCommit: SOURCE_COMMIT, receiptDigest: 'bad' },
    formal: { commit: SOURCE_COMMIT, artifactManifestDigest: 'c'.repeat(64) },
    requiredNativePlatforms: ['windows-x86_64', 'linux-x86_64'],
    requiredBrowsers: ['chromium', 'firefox', 'safari-equivalent'],
  });
  assert.equal(result.status, 'NO-GO');
  assert.match(result.failures.join('\n'), /linux-x86_64|sdk|firefox|safari|commit|digest/i);
});

test('OFSTD 1.0 expected owner 显式覆盖五个平台且 legacy crypto schema 保持兼容', () => {
  const paths = expectedArtifacts('1.0.0', { moduleName: 'ofstd' });
  const native = paths.filter((artifact) => artifact.kind === 'native');
  assert.equal(new Set(native.map((artifact) => `${artifact.platform}-${artifact.arch}`)).size, 5);
  assert.equal(new Set(native.map((artifact) => artifact.path)).size, native.length);
  const legacy = {
    version: '1.0.0',
    module: 'crypto',
    gitCommit: SOURCE_COMMIT,
    toolVersions: { node: '22.0.0', npm: '10.0.0' },
    artifacts: [],
    sbom: [],
  };
  assert.deepEqual(validateAgainstSchema(legacy, loadSchema('ofsl/schema/artifact-manifest.v1.schema.json')), []);
  const ofstdMissingStructured = { ...legacy, module: 'ofstd' };
  assert.notDeepEqual(validateAgainstSchema(ofstdMissingStructured, loadSchema('ofsl/schema/artifact-manifest.v1.schema.json')), []);
});

test('receipt graph positive fixture 必须覆盖五 native、三 browser、SDK/fresh/compat/formal authority', () => {
  const calls = [];
  const native = Object.fromEntries(['linux-x64', 'linux-aarch64', 'win32-x64', 'darwin-x64', 'darwin-arm64'].map((platform) => [platform, {
    receiptType: 'native-artifacts-receipt', status: 'GO', commit: SOURCE_COMMIT, receiptDigest: 'c'.repeat(64),
  }]));
  const wasm = {
    receiptType: 'wasm-artifacts-receipt', status: 'GO', commit: SOURCE_COMMIT, receiptDigest: 'c'.repeat(64),
    browser: { chromium: { status: 'passed' }, firefox: { status: 'passed' }, 'safari-equivalent': { status: 'passed', engine: 'webkit', equivalentFor: 'safari' } },
  };
  const receipt = (receiptType) => ({ receiptType, status: 'GO', commit: SOURCE_COMMIT, receiptDigest: 'c'.repeat(64) });
  const result = validateReceiptReferences({
    sourceCommit: SOURCE_COMMIT, artifactManifestDigest: 'd'.repeat(64), native, wasm,
    sdk: receipt('sdk-package-receipt'), fresh: receipt('fresh-offline-consumers-receipt'),
    compatibility: { ...receipt('compatibility-regression-receipt'), candidateCommit: SOURCE_COMMIT },
    formal: receipt('formal-gate-receipt'),
    authorityValidators: Object.fromEntries(['native', 'wasm', 'sdk', 'fresh', 'compatibility', 'formal'].map((kind) => [kind, () => { calls.push(kind); return []; }])),
  });
  assert.equal(result.status, 'GO');
  assert.deepEqual(calls.sort(), ['compatibility', 'formal', 'fresh', 'native', 'native', 'native', 'native', 'native', 'sdk', 'wasm']);
});
