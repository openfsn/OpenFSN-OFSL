import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  parseExecutionMode,
  parseArguments,
  appendNativeConsumerToolchainArgs,
  findArtifact,
  resolveNetworkV2ReleaseVersion,
  runConsumers,
  preflightLoopbackFixture,
  validateLaneContract,
} from '../../scripts/examples/network-v2/run-consumers.mjs';
import { runFamilyConsumers } from '../../scripts/examples/network-v2/run-family-consumers.mjs';
import {
  readReportsWorktreeStatus,
  collectFamilyEvidence,
  verifyFamilyRunReceipt,
  writeFamilyRunReceipt,
} from '../../scripts/examples/network-v2/family-run-receipt.mjs';
import { startLoopbackFixtureProcess } from '../../scripts/examples/network-v2/loopback-fixture.mjs';
import * as gatewayConsumer from '../../scripts/examples/network-v2/run-server-gateway-consumers.mjs';
import * as nativeConsumer from '../../scripts/examples/network-v2/run-consumers.mjs';
import { installArtifacts } from '../../scripts/examples/network-v2/chat-asset-server.mjs';
import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';
import { packOne } from '../../scripts/sdk/pack.mjs';
import { createHash } from 'node:crypto';
import { calculateReceiptDigest } from '../../scripts/release/lib/receipt-contract.mjs';
import { createModuleSetBuildPlan } from '../../scripts/cmake/module-set-build-plan.mjs';
import { resolveModuleProfile, resolveModuleSdkDependencyUnits } from '../../scripts/generator/load-sdk-targets.mjs';
import { createOfslOutputLayoutBinding, resolveOfslNativeOutputRoots, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { createNativeCmakeConfiguration } from '../../scripts/native/native-cmake-toolchain.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const consumerRunnerPath = resolve(root, 'scripts/examples/network-v2/run-consumers.mjs');
const TEST_RELEASE_VERSION = '2.8.0';
const lanes = ['capability', 'dns', 'tcp', 'udp', 'http', 'websocket', 'server'];

test('正式 reports 读回只排除当前 receipt 对并拒绝额外源码或 report', () => {
  const workspace = mkdtempSync(resolve(root, 'temp/network-reports-status-'));
  const reportDirectory = resolve(workspace, 'reports/network/2.8.0/candidate');
  const receiptPath = resolve(reportDirectory, 'family.json');
  const sidecarPath = `${receiptPath}.sha256.json`;
  const runGit = (args) => {
    const result = spawnSync('git', args, { cwd: workspace, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };
  try {
    runGit(['init', '--quiet']);
    mkdirSync(reportDirectory, { recursive: true });
    writeFileSync(receiptPath, 'receipt\n');
    writeFileSync(sidecarPath, 'sidecar\n');
    assert.equal(readReportsWorktreeStatus(receiptPath, { workspaceRoot: workspace }), '');

    const sourcePath = resolve(workspace, 'src/extra.cpp');
    mkdirSync(resolve(workspace, 'src'), { recursive: true });
    writeFileSync(sourcePath, 'extra\n');
    assert.match(readReportsWorktreeStatus(receiptPath, { workspaceRoot: workspace }), /src[\\/]extra\.cpp/u);
    rmSync(sourcePath, { force: true });

    const otherReportPath = resolve(reportDirectory, 'other.json');
    writeFileSync(otherReportPath, 'other\n');
    assert.match(readReportsWorktreeStatus(receiptPath, { workspaceRoot: workspace }), /other\.json/u);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('Native EXE 旁 DLL 必须存在且摘要与 CMake 交付一致', () => {
  const sandbox = mkdtempSync(resolve(root, 'temp/network-runtime-deploy-'));
  const executable = resolve(sandbox, 'consumer.exe');
  const bytes = Buffer.from('current runtime fixture\n');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const materialized = { compositions: { network: { sharedNetworkRuntime: { library: 'ofsl_network_native_runtime_v1.dll', sha256 } } } };
  try {
    assert.throws(() => nativeConsumer.verifyConsumerRuntime(executable, materialized, 'win32'), /缺少.*runtime/u);
    const dll = resolve(sandbox, 'ofsl_network_native_runtime_v1.dll');
    writeFileSync(dll, bytes);
    assert.equal(nativeConsumer.verifyConsumerRuntime(executable, materialized, 'win32').sha256, sha256);
    writeFileSync(dll, 'old runtime');
    assert.throws(() => nativeConsumer.verifyConsumerRuntime(executable, materialized, 'win32'), /摘要/u);
  } finally { rmSync(sandbox, { recursive: true, force: true }); }
});

test('Network generic C++ consumer 必须绑定正式 producer 工具链、/MT，并保留 cache readback', () => {
  const toolchain = {
    key: 'msvc-14.44.35207',
    compiler: 'C:/Program Files/Microsoft Visual Studio/2022/BuildTools/VC/Tools/MSVC/14.44.35207/bin/Hostx64/x64/cl.exe',
    linker: 'C:/Program Files/Microsoft Visual Studio/2022/BuildTools/VC/Tools/MSVC/14.44.35207/bin/Hostx64/x64/link.exe',
  };
  assert.deepEqual(
    appendNativeConsumerToolchainArgs(['-S', 'consumer', '-B', 'build'], { platform: 'win32', toolchain }),
    [
      '-S', 'consumer', '-B', 'build',
      `-DCMAKE_C_COMPILER=${toolchain.compiler}`,
      `-DCMAKE_CXX_COMPILER=${toolchain.compiler}`,
      `-DCMAKE_LINKER=${toolchain.linker}`,
      '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded',
    ],
  );
  const runner = readFileSync(consumerRunnerPath, 'utf8');
  assert.match(runner, /resolveNativeTools/u);
  assert.doesNotMatch(runner, /requiredNativeToolset|requiredEdition:\s*'Professional'/u);
  assert.throws(() => appendNativeConsumerToolchainArgs([], { platform: 'win32', toolchain: { ...toolchain, key: 'msvc-14.36.32532' } }), /toolset/u);
  assert.match(runner, /resolveNativeCmakeToolchain/u);
  assert.match(runner, /assertNativeCmakeCacheConfiguration/u);
});

test('Gateway 独立依赖绑定原始包摘要与源码，篡改包被拒绝', () => {
  const dependency = gatewayConsumer.verifyGatewayDependency();
  assert.equal(dependency.version, '2.5.0');
  assert.match(dependency.sourceCommit, /^[a-f0-9]{40}$/u);
  assert.match(dependency.sha256, /^[a-f0-9]{64}$/u);
  const sandbox = mkdtempSync(resolve(root, 'temp/network-gateway-binding-'));
  try {
    const artifact = resolve(sandbox, 'gateway.tgz');
    writeFileSync(artifact, 'tampered gateway\n');
    assert.throws(() => gatewayConsumer.verifyGatewayDependency({ artifact }), /摘要不匹配/u);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('网络混版消费者使用真实 tgz，保留隔离与 Gateway 固定摘要拒绝', async (t) => {
  const tempRoot = resolve(root, 'temp');
  assertOwnedPath({ baseRoot: root, target: tempRoot, label: 'Network 测试临时目录' });
  mkdirSync(tempRoot, { recursive: true });
  const owner = mkdtempSync(resolve(tempRoot, 'network-independent-'));
  const previous = process.env.OPENFSN_OFSL_OUTPUT_LAYOUT;
  let passedSubtests = 0;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENFSN_OFSL_OUTPUT_LAYOUT;
    else process.env.OPENFSN_OFSL_OUTPUT_LAYOUT = previous;
    if (passedSubtests === 4) {
      assertOwnedPath({ baseRoot: root, target: owner, label: 'Network 测试夹具清理' });
      rmSync(owner, { recursive: true, force: true });
    }
  });
  const cleanupConsumerRun = (runRoot) => {
    const consumerRoot = resolve(tempRoot, 'network-v2/consumers');
    assertOwnedPath({ baseRoot: root, target: consumerRoot, label: 'Network 消费者临时目录' });
    assertOwnedPath({ baseRoot: consumerRoot, target: runRoot, label: 'Network 消费者夹具清理' });
    assert.equal(dirname(runRoot), consumerRoot);
    assert.match(basename(runRoot), new RegExp(`^server-\\d+-${process.pid}$`, 'u'));
    rmSync(runRoot, { recursive: true, force: true });
  };
  const layout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: owner, outputTarget: 'web' });
  process.env.OPENFSN_OFSL_OUTPUT_LAYOUT = JSON.stringify(createOfslOutputLayoutBinding(layout));
  const artifacts = layout.paths.packages;
  mkdirSync(artifacts, { recursive: true });
  const makePackage = (name, version, dependencies, destination = artifacts) => {
    const source = mkdtempSync(resolve(owner, 'source-'));
    writeFileSync(resolve(source, 'package.json'), JSON.stringify({ name, version, type: 'module', exports: { '.': './index.js' }, dependencies }));
    writeFileSync(resolve(source, 'index.js'), 'export const fixture = true;\n');
    return packOne({ name, dir: source }, 'test', destination, { stagingRoot: resolve(owner, 'pack-stage') });
  };
  const runtime = '@openfsn/ofsl-runtime';
  const network = '@openfsn/ofsl-network';
  makePackage(runtime, '2.8.1', {});
  makePackage(network, '2.8.3', { [runtime]: '2.8.1' });
  for (const suffix of ['http', 'websocket', 'server']) {
    makePackage(`@openfsn/ofsl-network-${suffix}`, '2.8.3', { [runtime]: '2.8.1', [network]: '2.8.3' });
  }
  await t.test('原 server Gateway 入口通过混版包预检并抵达缺失固定 Gateway 的真实拒绝', async () => {
    let entered = false;
    const output = await gatewayConsumer.runServerGatewayConsumers(['--ts-only', '--release-version', '2.8.3'], {
      fixturePreflight: () => { entered = true; gatewayConsumer.verifyGatewayDependency(); },
    });
    const result = output.server.results[0];
    assert.equal(entered, true, JSON.stringify(output));
    assert.equal(output.status, 'blocked');
    assert.match(result.reason, /缺少正式 tgz.*ofsl-network-gateway-2\.5\.0/u);
    assert.equal(output.gateway, null);
    cleanupConsumerRun(result.runRoot);
    passedSubtests += 1;
  });
  await t.test('server TS 链离线安装实际混版包并核验 runtime 身份', () => {
    const output = runConsumers(['--lane', 'server', '--ts-only', '--release-version', '2.8.3'],
      { fixturePreflight: () => ({ status: 'pass' }) });
    const result = output.results[0];
    assert.equal(JSON.parse(readFileSync(resolve(result.runRoot, 'typescript/node_modules/@openfsn/ofsl-runtime/package.json'))).version, '2.8.1', JSON.stringify(output));
    assert.equal(JSON.parse(readFileSync(resolve(result.runRoot, 'typescript/node_modules/@openfsn/ofsl-network-server/package.json'))).version, '2.8.3');
    assert.equal(result.ts.status, 'fail');
    assert.notEqual(result.ts.typecheck.status, 0, '夹具不实现真实 Network API，应在类型检查处停止');
    cleanupConsumerRun(result.runRoot);
    passedSubtests += 1;
  });
  writeFileSync(resolve(artifacts, 'openfsn-ofsl-network-gateway-2.5.0.tgz'), '摘要不符的 gateway 夹具\n');
  await t.test('Gateway 实际路径读取接受混版，仍拒绝不符固定摘要的依赖', () => {
    const inputs = gatewayConsumer.resolveGatewayOfslArtifacts('2.8.3');
    assert.deepEqual(inputs.map(({ identity, artifact }) => [identity.name, identity.version, artifact.split(/[\\/]/u).at(-1)]), [
      ['@openfsn/ofsl-network-server', '2.8.3', 'openfsn-ofsl-network-server-2.8.3.tgz'],
      ['@openfsn/ofsl-network', '2.8.3', 'openfsn-ofsl-network-2.8.3.tgz'],
      ['@openfsn/ofsl-runtime', '2.8.1', 'openfsn-ofsl-runtime-2.8.1.tgz'],
    ]);
    const runtimeArchive = resolve(artifacts, 'openfsn-ofsl-runtime-2.8.1.tgz');
    renameSync(runtimeArchive, `${runtimeArchive}.hold`);
    try {
      assert.throws(() => gatewayConsumer.resolveGatewayOfslArtifacts('2.8.3'), /缺少正式 tgz.*ofsl-runtime-2\.8\.1/u);
    } finally { renameSync(`${runtimeArchive}.hold`, runtimeArchive); }
    assert.throws(() => gatewayConsumer.verifyGatewayDependency(), /Gateway 依赖原始包摘要不匹配/u);
    passedSubtests += 1;
  });
  await t.test('chat 离线安装四个真实混版包并拒绝安装包身份或依赖篡改', () => {
    const installed = installArtifacts(resolve(owner, 'chat-good'), '2.8.3');
    assert.equal(installed.artifacts.length, 4);
    for (const [name, packageRoot] of Object.entries(installed.packages)) {
      const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json')));
      assert.equal(manifest.version, name === runtime ? '2.8.1' : '2.8.3');
      assert.equal(lstatSync(packageRoot).isSymbolicLink(), false);
    }
    for (const artifact of installed.artifacts) assert.equal(artifact.sha256, createHash('sha256').update(readFileSync(artifact.path)).digest('hex'));
    const httpArchive = resolve(artifacts, 'openfsn-ofsl-network-http-2.8.3.tgz');
    const replacementRoot = resolve(owner, 'replacement');
    mkdirSync(replacementRoot);
    for (const change of ['版本', '依赖']) {
      const version = change === '版本' ? '2.8.0' : '2.8.3';
      const replacement = makePackage('@openfsn/ofsl-network-http', version,
        { [runtime]: change === '依赖' ? '^2.8.0' : '2.8.1', [network]: '2.8.3' }, replacementRoot);
      renameSync(httpArchive, `${httpArchive}.hold`);
      renameSync(replacement, httpArchive);
      try {
        assert.throws(() => installArtifacts(resolve(owner, `chat-${change}`), '2.8.3'), change === '版本' ? /制品版本/u : /依赖.*不匹配/u);
      } finally {
        rmSync(httpArchive);
        renameSync(`${httpArchive}.hold`, httpArchive);
      }
    }
    passedSubtests += 1;
  });
});

test('七个 Network lane 都具备 package-first/source-free 示例入口', () => {
  for (const lane of lanes) {
    const contract = validateLaneContract(lane);
    assert.ok(contract.descriptorPath.startsWith(root), `${lane} descriptor 必须位于仓库示例目录`);
    assert.match(contract.cmake, /find_package\(OpenFSNOFSLNetwork CONFIG REQUIRED\)/u);
    assert.doesNotMatch(contract.cmake, /SDK_ROOT|_cpp_sdk_static|add_subdirectory|FetchContent|\b(?:cl|link)(?:\.exe)?\b/iu);
    assert.doesNotMatch(contract.cpp, /cpp[\\/]core|cpp[\\/]c_api|dist[\\/](?:cpp|cpp_sdk)|_cpp_sdk_static|libcurl|libwebsockets/iu);
    const escapedPackage = contract.descriptor.package.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    assert.match(contract.typescript, new RegExp(`from ['"]${escapedPackage}(?:/[^'"]+)?['"]`, 'u'));
  }
});

test('Network runner 参数只允许逐 lane 或全量，不支持隐式 fallback', () => {
  assert.deepEqual(parseArguments(['--all']), lanes);
  assert.deepEqual(parseArguments(['--lane', 'dns']), ['dns']);
  assert.equal(parseArguments([]), null);
  assert.equal(parseArguments(['--lane', 'unknown']), null);
});

test('Network runner 支持独立 TS/WASM 或 Native 执行，禁止同时选择两者', () => {
  assert.deepEqual(parseExecutionMode(['--ts-only']), { tsOnly: true, cppOnly: false });
  assert.deepEqual(parseExecutionMode(['--cpp-only']), { tsOnly: false, cppOnly: true });
  assert.deepEqual(parseExecutionMode([]), { tsOnly: false, cppOnly: false });
  assert.equal(parseExecutionMode(['--ts-only', '--cpp-only']), null);
});

test('Network consumer 版本必须由唯一 semver 参数显式提供', () => {
  assert.equal(resolveNetworkV2ReleaseVersion(['--release-version', TEST_RELEASE_VERSION]), TEST_RELEASE_VERSION);
  assert.equal(resolveNetworkV2ReleaseVersion([`--release-version=${TEST_RELEASE_VERSION}`]), TEST_RELEASE_VERSION);
  assert.throws(() => resolveNetworkV2ReleaseVersion([]), /必须恰好提供一个有效 semver/u);
  assert.throws(
    () => resolveNetworkV2ReleaseVersion(['--release-version', 'not-semver']),
    /有效 semver/u,
  );
  assert.throws(() => resolveNetworkV2ReleaseVersion([
    '--release-version', TEST_RELEASE_VERSION, '--release-version', TEST_RELEASE_VERSION,
  ]), /必须恰好提供一个有效 semver/u);
});

test('Network consumer CLI 必须把参数化版本交给真实 consumer 流程', () => {
  const result = spawnSync(process.execPath, [
    consumerRunnerPath,
    '--lane', 'dns',
    '--cpp-only',
    '--release-version', TEST_RELEASE_VERSION,
  ], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.notEqual(result.status, 2, `CLI 不得在版本固定校验阶段退出 2：${result.stderr || result.stdout}`);
});

test('family runner 使用既有 loopback fixture 生命周期并将版本转交所有 lane', async () => {
  const forwarded = [];
  let closed = 0;
  const output = await runFamilyConsumers(['--ts-only', '--release-version', TEST_RELEASE_VERSION], {
    startFixtures: async () => ({ close: async () => { closed += 1; } }),
    runLane: async (lane, args) => {
      forwarded.push({ lane, args });
      return { status: 'pass' };
    },
    runServerGateway: async (args) => {
      forwarded.push({ lane: 'server', args });
      return { status: 'pass' };
    },
    runFamilyCpp: () => {
      throw new Error('ts-only 不得执行 family C++ consumer');
    },
  });
  assert.equal(output.status, 'pass');
  assert.equal(output.version, TEST_RELEASE_VERSION);
  assert.equal(closed, 1, 'family runner 必须关闭自行启动的 loopback fixture');
  assert.equal(forwarded.length, 7);
  for (const item of forwarded) {
    assert.deepEqual(item.args.slice(0, 2), ['--release-version', TEST_RELEASE_VERSION]);
    assert.equal(item.args.includes('2.6.0'), false);
  }
});

test('family runner 完整模式把同一版本交给 family C++ consumer', async () => {
  let familyVersion;
  const output = await runFamilyConsumers(['--release-version', TEST_RELEASE_VERSION], {
    startFixtures: async () => ({ close: async () => {} }),
    runLane: async () => ({ status: 'pass' }),
    runServerGateway: async () => ({ status: 'pass' }),
    runFamilyCpp: async (version) => {
      familyVersion = version;
      return { status: 'pass', version };
    },
  });
  assert.equal(output.status, 'pass');
  assert.equal(familyVersion, TEST_RELEASE_VERSION);
  assert.equal(output.familyCpp.version, TEST_RELEASE_VERSION);
});

test('family runner receipt 首次写入、重复写入拒绝且可只读读回', async () => {
  const receiptDir = mkdtempSync(resolve(root, 'temp/network-v2-family-receipt-'));
  let starts = 0;
  const dependencies = {
    startFixtures: async () => { starts += 1; return { close: async () => {} }; },
    runLane: async () => ({ status: 'pass' }),
    runServerGateway: async () => ({ status: 'pass' }),
    runFamilyCpp: async (version) => ({ status: 'pass', version }),
  };
  try {
    const output = await runFamilyConsumers(['--release-version', TEST_RELEASE_VERSION, '--receipt-dir', receiptDir], dependencies);
    const receiptPath = resolve(receiptDir, 'family.json');
    assert.equal(output.receiptPath, receiptPath);
    assert.equal(existsSync(receiptPath), true);
    await assert.rejects(
      () => runFamilyConsumers(['--release-version', TEST_RELEASE_VERSION, '--receipt-dir', receiptDir], dependencies),
      /已存在|拒绝覆盖/u,
    );
    assert.equal(starts, 1, '重复回执必须在启动消费者前拒绝');
    const verified = await runFamilyConsumers(['--verify-receipt', receiptPath]);
    assert.equal(verified.status, 'pass');
    assert.equal(verified.candidate, false);
    assert.equal(verified.receipt.diagnostic, true);
    assert.equal(verified.receipt.evidence.source.head, verified.receipt.sourceHead);
    assert.ok(verified.receipt.evidence.requiredCases.some((entry) => entry.lane === 'dns'));
    const raw = readFileSync(receiptPath);
    await runFamilyConsumers(['--verify-receipt', receiptPath]);
    assert.deepEqual(readFileSync(receiptPath), raw, '读回不得改写原始字节');
    writeFileSync(receiptPath, raw.toString('utf8').replaceAll('\n', '\r\n'));
    await assert.rejects(() => runFamilyConsumers(['--verify-receipt', receiptPath]), /原始字节摘要/u);
    writeFileSync(receiptPath, raw);
    const tampered = JSON.parse(readFileSync(receiptPath, 'utf8'));
    tampered.status = 'fail';
    writeFileSync(receiptPath, `${JSON.stringify(tampered)}\n`, 'utf8');
    await assert.rejects(
      () => runFamilyConsumers(['--verify-receipt', receiptPath]),
      /receipt 校验失败|canonical payload 摘要/u,
    );
  } finally {
    rmSync(receiptDir, { recursive: true, force: true });
  }
});

test('family runner 缺失 lane 状态是 fail，越界回执在执行前拒绝', async () => {
  const dependencies = {
    startFixtures: async () => ({ close: async () => {} }),
    runLane: async () => ({}),
    runServerGateway: async () => ({ status: 'pass' }),
    runFamilyCpp: async () => ({ status: 'pass' }),
  };
  assert.equal((await runFamilyConsumers(['--release-version', TEST_RELEASE_VERSION], dependencies)).status, 'fail');
  for (const receiptDirectory of ['../outside-receipt', 'reports/network/2.7.0/new-receipt', 'reports/network/2.8.0/mock-receipt']) {
    await assert.rejects(() => runFamilyConsumers([
      '--release-version', TEST_RELEASE_VERSION, '--receipt-dir', receiptDirectory,
    ], { ...dependencies, startFixtures: async () => { throw new Error('不应启动 fixture'); } }),
    /本仓 temp|历史 2.7.0|完整真实入口/u);
  }
});

test('family receipt 读回重新计算文件证据，并拒绝正式入口缺失聚合证据', () => {
  const receiptDir = mkdtempSync(resolve(root, 'temp/network-v2-family-evidence-'));
  const evidenceFile = resolve(receiptDir, 'consumer.exe');
  const output = {
    version: TEST_RELEASE_VERSION,
    status: 'pass',
    lanes: [{
      lane: 'dns', status: 'pass', runRoot: receiptDir,
      cpp: {
        status: 'pass', executable: evidenceFile,
        nativeRuntime: { path: evidenceFile },
        materialized: { path: evidenceFile, files: [] },
        result: { caseId: 'NET-DNS-RESOLVE-001', status: 'pass' },
      },
    }],
    familyCpp: null,
  };
  try {
    writeFileSync(evidenceFile, 'bound native evidence\n', 'utf8');
    const receiptPath = writeFamilyRunReceipt(receiptDir, output, ['--cpp-only', '--release-version', TEST_RELEASE_VERSION], { diagnostic: true });
    assert.equal(verifyFamilyRunReceipt(receiptPath).status, 'pass');
    writeFileSync(evidenceFile, 'tampered native evidence\n', 'utf8');
    assert.throws(() => verifyFamilyRunReceipt(receiptPath), /文件证据读回失败.*摘要/u);
    writeFileSync(evidenceFile, 'bound native evidence\n', 'utf8');
    rmSync(evidenceFile, { force: true });
    assert.throws(() => verifyFamilyRunReceipt(receiptPath), /文件证据读回失败/u);
    assert.throws(
      () => writeFamilyRunReceipt(resolve(receiptDir, 'formal'), { version: TEST_RELEASE_VERSION, status: 'pass', lanes: [], familyCpp: null }, ['--release-version', TEST_RELEASE_VERSION]),
      /正式 receipt 证据不完整/u,
    );
  } finally {
    rmSync(receiptDir, { recursive: true, force: true });
  }
});

test('formal receipt 不能通过重算摘要删除 lane case 与文件证据', async () => {
  const receiptDir = mkdtempSync(resolve(root, 'temp/network-v2-family-receipt-tamper-'));
  const dependencies = {
    startFixtures: async () => ({ close: async () => {} }),
    runLane: async () => ({ status: 'pass' }),
    runServerGateway: async () => ({ status: 'pass' }),
    runFamilyCpp: async (version) => ({ status: 'pass', version }),
  };
  try {
    await runFamilyConsumers(['--release-version', TEST_RELEASE_VERSION, '--receipt-dir', receiptDir], dependencies);
    const receiptPath = resolve(receiptDir, 'family.json');
    const tampered = JSON.parse(readFileSync(receiptPath, 'utf8'));
    tampered.diagnostic = false;
    tampered.evidence.files = [];
    tampered.evidence.missing = [];
    tampered.evidence.lanes = tampered.evidence.lanes.map((lane) => ({ ...lane, requiredCaseIds: [], actualCases: [] }));
    tampered.evidence.familyCpp = { status: 'pass' };
    tampered.evidence.gateway = {
      observations: {
        managementDenied: true,
        tokenDenied: true,
        sdkPermissionDeniedWithoutListener: true,
        quotaDenied: true,
        httpRoundTrip: true,
        resourcesReclaimed: true,
      },
    };
    const payload = { ...tampered };
    delete payload.receiptDigest;
    tampered.receiptDigest = calculateReceiptDigest(payload);
    const raw = `${JSON.stringify(tampered)}\n`;
    writeFileSync(receiptPath, raw, 'utf8');
    writeFileSync(`${receiptPath}.sha256.json`, `${JSON.stringify({ file: 'family.json', sha256: createHash('sha256').update(raw).digest('hex') })}\n`, 'utf8');
    assert.throws(() => verifyFamilyRunReceipt(receiptPath), /required case|文件证据|Gateway/u);
  } finally {
    rmSync(receiptDir, { recursive: true, force: true });
  }
});

test('已有完整 loopback fixture 可复用且不再启动第二个实例', async () => {
  const reused = await startLoopbackFixtureProcess({
    probe: () => ({ status: 'pass' }),
    spawnProcess: () => {
      throw new Error('完整 fixture 已就绪时不得启动第二个实例');
    },
  });
  assert.equal(reused.fixtures.length, 3);
  await reused.close();
});

test('TCP/HTTP/WebSocket fixture 探测失败时 fail-closed 为 blocked', () => {
  const probed = [];
  for (const lane of ['tcp', 'http', 'websocket']) {
    const result = preflightLoopbackFixture(lane, {
      probe: (fixture) => {
        probed.push(fixture.lane);
        return { status: 'blocked', reason: 'fixture unavailable' };
      },
    });
    assert.equal(result.status, 'blocked');
    assert.match(result.reason, /fixture unavailable/u);
  }
  assert.deepEqual(probed, ['tcp', 'http', 'websocket']);
  assert.equal(preflightLoopbackFixture('dns').status, 'pass');
});

test('runner 在 Native-only 路径也会先阻断缺失 fixture', () => {
  const output = runConsumers(['--lane', 'tcp', '--cpp-only', '--release-version', TEST_RELEASE_VERSION], {
    fixturePreflight: () => ({
      status: 'blocked',
      fixture: { lane: 'tcp', host: '127.0.0.1', port: 39001 },
      reason: 'fixture unavailable',
    }),
  });
  try {
    assert.equal(output.status, 'blocked');
    assert.equal(output.results[0].status, 'blocked');
    assert.match(output.results[0].reason, /fixture unavailable/u);
    assert.equal(output.results[0].cpp, undefined);
  } finally {
    rmSync(output.results[0].runRoot, { recursive: true, force: true });
  }
});

test('capability lane 的 TS-only 正向路径安装 tgz、发现包内 WASM 并执行 case', (t) => {
  const artifacts = [
    resolve(root, `dist/_artifacts/openfsn-ofsl-network-${TEST_RELEASE_VERSION}.tgz`),
    resolve(root, `dist/_artifacts/openfsn-ofsl-runtime-${TEST_RELEASE_VERSION}.tgz`),
  ];
  if (!artifacts.every((artifact) => existsSync(artifact))) {
    t.skip('当前 checkout 未提供 capability 正式 tgz，保留为可用制品时的正向门禁');
    return;
  }
    const output = runConsumers(['--lane', 'capability', '--ts-only', '--release-version', TEST_RELEASE_VERSION]);
  const laneResult = output.results[0];
  try {
    assert.equal(output.status, 'pass', JSON.stringify(output));
    assert.equal(laneResult.cpp, null);
    assert.equal(laneResult.ts.status, 'pass');
    assert.match(laneResult.ts.wasm, /node_modules[\\/]@openfsn[\\/]ofsl-network[\\/]/u);
    assert.match(laneResult.ts.wasm, /network_capability\.wasm$/u);
    assert.match(laneResult.ts.glue, /network_capability\.wasm\.js$/u);
    assert.equal(existsSync(resolve(laneResult.runRoot, 'typescript/node_modules/@openfsn/ofsl-network/package.json')), true);
  } finally {
    rmSync(laneResult.runRoot, { recursive: true, force: true });
  }
});

test('extension lane 在隔离 artifact fixture 解析版本且缺失版本 fail-closed', () => {
  const artifactsRoot = mkdtempSync(resolve(root, 'temp', 'network-extension-artifact-'));
  try {
    const expected = resolve(artifactsRoot, `openfsn-ofsl-network-http-${TEST_RELEASE_VERSION}.tgz`);
    writeFileSync(expected, 'fixture artifact\n', 'utf8');
    assert.equal(findArtifact('openfsn-ofsl-network-http', TEST_RELEASE_VERSION, { artifactsRoot }), expected);
    assert.throws(
      () => findArtifact('openfsn-ofsl-network-http', '0.0.0-missing', { artifactsRoot }),
      /缺少正式 tgz/u,
    );
  } finally {
    rmSync(artifactsRoot, { recursive: true, force: true });
  }
});

test('Network 示例脚本和测试不含直接编译器/链接器调用', () => {
  const script = readFileSync(resolve(root, 'scripts/examples/network-v2/run-consumers.mjs'), 'utf8');
  assert.doesNotMatch(script, /^\s*(?:cl|link)(?:\.exe)?(?:\s|["'])/imu);
});


test('Network 版本布局必须读取显式 output 绑定的 tgz 与独立 profile manifest', () => {
  const outputRoot = mkdtempSync(resolve(root, 'temp/network-version-layout-'));
  writeFileSync(resolve(outputRoot, 'README.md'), '本任务 Network 版本布局测试夹具；保留供验收回读。\n');
  const version = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8')).version;
  const candidateId = 'network-layout-focused';
  const runRoot = resolve(outputRoot, 'dist/candidates', version, candidateId);
  const artifact = resolve(runRoot, '_artifacts', `openfsn-ofsl-network-${version}.tgz`);
  mkdirSync(dirname(artifact), { recursive: true });
  writeFileSync(artifact, '版本布局路径夹具\n');
  const previous = process.env.OPENFSN_OFSL_OUTPUT_LAYOUT;
  process.env.OPENFSN_OFSL_OUTPUT_LAYOUT = JSON.stringify({ sourceRoot: root, outputBaseRoot: outputRoot, mode: 'release', candidateId });
  try {
    assert.equal(findArtifact('openfsn-ofsl-network', version), artifact);
    const child = spawnSync(process.execPath, ['--input-type=module', '-e',
      `import { findArtifact } from './scripts/examples/network-v2/run-consumers.mjs'; process.stdout.write(findArtifact('openfsn-ofsl-network', '${version}'));`,
    ], { cwd: root, encoding: 'utf8', windowsHide: true });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stdout, artifact, '真实子进程必须继承同一 output 绑定');
    const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8'));
    const profiles = ['network', 'network_http', 'network_websocket', 'network_server'];
    for (const profile of profiles) {
      const deliveryRoot = resolve(runRoot, 'sdk/modules', profile);
      const prefix = resolve(deliveryRoot, 'compositions', profile, 'cpp');
      mkdirSync(prefix, { recursive: true });
      const bytes = Buffer.from(JSON.stringify({ sharedNetworkRuntime: { library: 'ofsl_network_native_runtime_v1.dll', sha256: 'a'.repeat(64) } }));
      const relative = `compositions/${profile}/cpp/composition.json`;
      writeFileSync(resolve(prefix, 'composition.json'), bytes);
      writeFileSync(resolve(deliveryRoot, 'manifest.json'), JSON.stringify({
        releaseVersion: version, modules: registry.sdkCompositions[profile].contractUnits,
        selection: { profile, modules: registry.sdkCompositions[profile].contractUnits },
        files: [{ path: relative, sha256: createHash('sha256').update(bytes).digest('hex') }],
      }));
    }
    const materialized = nativeConsumer.readMaterializedSdkManifest(version, profiles);
    assert.equal(materialized.modules.length, 7);
    assert.equal(materialized.manifests.length, 4);
    const evidence = collectFamilyEvidence({ familyCpp: { materialized } }, version);
    assert.equal(evidence.files.filter((entry) => entry.role.startsWith('familyCpp.manifest:')).length, 4);
    for (const profile of profiles) assert.ok(evidence.files.some((entry) => entry.path.endsWith(`/sdk/modules/${profile}/compositions/${profile}/cpp/composition.json`)), '回执必须绑定每个 profile 的实际交付文件');
    for (const profile of profiles) assert.equal(materialized.compositions[profile].path, resolve(runRoot, 'sdk/modules', profile, 'compositions', profile, 'cpp'));
    assert.throws(() => nativeConsumer.readMaterializedSdkManifest('0.0.0', profiles), /版本/u);
    const damaged = resolve(runRoot, 'sdk/modules/network_http/compositions/network_http/cpp/composition.json');
    writeFileSync(damaged, '篡改的交付文件\n');
    assert.throws(() => nativeConsumer.readMaterializedSdkManifest(version, profiles), /摘要漂移/u);
  } finally {
    if (previous === undefined) delete process.env.OPENFSN_OFSL_OUTPUT_LAYOUT;
    else process.env.OPENFSN_OFSL_OUTPUT_LAYOUT = previous;
  }
});


test('Network producer 绑定拒绝工具链、CRT及交付库原字节漂移', () => {
  const outputRoot = mkdtempSync(resolve(root, 'temp/network-producer-layout-'));
  writeFileSync(resolve(outputRoot, 'README.md'), '本任务 Native producer 绑定测试夹具；保留供验收回读。\n');
  const layout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: outputRoot, outputTarget: 'windows-x64' });
  const runtimeBytes = Buffer.from('本轮 runtime 原字节\n');
  const libraryBytes = Buffer.from('本轮 DNS 静态库原字节\n');
  const runtimeHash = createHash('sha256').update(runtimeBytes).digest('hex');
  const libraryHash = createHash('sha256').update(libraryBytes).digest('hex');
  const toolchain = {
    key: 'msvc-14.44.35207', compiler: 'C:/VS/VC/Tools/MSVC/14.44.35207/bin/Hostx64/x64/cl.exe',
    linker: 'C:/VS/VC/Tools/MSVC/14.44.35207/bin/Hostx64/x64/link.exe',
  };
  const cmakeTools = { cmake: 'C:/fixture/cmake.exe', ninja: 'C:/fixture/ninja.exe' };
  const configuration = createNativeCmakeConfiguration({ toolchain, cmakeTools, nativeTools: { vcvars: 'C:/fixture/vcvars.bat' } });
  const binding = { actualTarget: 'windows-x64', generator: 'Ninja', toolchainKey: toolchain.key,
    configurationKey: configuration.key, toolchainIdentity: configuration, configuration, toolchain };
  const nativeRoot = resolveOfslNativeOutputRoots(layout, { configurationKey: configuration.key }).build;
  const modules = ['network_dns'];
  const sdkSurfaces = modules.map((unit) => resolveModuleProfile(unit).sdkSurface);
  const plan = createModuleSetBuildPlan({ root, lane: 'native', modules, sdkSurfaces,
    sdkDependencyModules: resolveModuleSdkDependencyUnits(modules), outputLayout: layout, ...binding });
  const cmakeRoot = plan.buildDir;
  mkdirSync(resolve(nativeRoot, 'network-providers'), { recursive: true });
  mkdirSync(resolve(nativeRoot, 'network_dns'), { recursive: true });
  mkdirSync(cmakeRoot, { recursive: true });
  writeFileSync(resolve(nativeRoot, 'network-providers/ofsl_network_native_runtime_v1.dll'), runtimeBytes);
  const producerLibrary = resolve(nativeRoot, 'network_dns/ofsl_network_dns_static.lib');
  writeFileSync(producerLibrary, libraryBytes);
  const materialized = { modules: ['network_dns'], compositions: { network: {
    sharedNetworkRuntime: { library: 'ofsl_network_native_runtime_v1.dll', sha256: runtimeHash },
    files: [{ path: 'delivery/ofsl_network_dns_static.lib', sha256: libraryHash }],
  } } };
  const cachePath = resolve(cmakeRoot, 'CMakeCache.txt');
  const cache = [
    `CMAKE_HOME_DIRECTORY:INTERNAL=${root}`, `OFSL_OUTPUT_BASE_ROOT:PATH=${layout.paths.outputBaseRoot}`,
    `OFSL_OUTPUT_MODE:STRING=${layout.paths.mode}`, `OFSL_CANDIDATE_ID:STRING=${layout.paths.candidateId ?? ''}`,
    `OFSL_OUTPUT_TARGET:STRING=${layout.paths.outputTarget}`, 'OFSL_TARGET_WASM:BOOL=OFF',
    'OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION:BOOL=ON',
    'OFSL_SDK_SURFACE:STRING=DNS', 'OFSL_SDK_DEPENDENCY_MODULES:STRING=network_capability',
    'CMAKE_GENERATOR:INTERNAL=Ninja', `OFSL_NATIVE_CONFIGURATION_KEY:STRING=${configuration.key}`,
    'OFSL_MODULE:STRING=network_dns', `OFSL_GENERATED_OUTPUT_ROOT:PATH=${layout.paths.generated}`,
    `OFSL_NATIVE_OUTPUT_ROOT:PATH=${nativeRoot}`, `CMAKE_C_COMPILER:FILEPATH=${toolchain.compiler}`,
    `CMAKE_CXX_COMPILER:FILEPATH=${toolchain.compiler}`, `CMAKE_LINKER:FILEPATH=${toolchain.linker}`,
    `CMAKE_MAKE_PROGRAM:FILEPATH=${cmakeTools.ninja}`,
    'CMAKE_MSVC_RUNTIME_LIBRARY:STRING=MultiThreaded$<$<CONFIG:Debug>:Debug>', 'CMAKE_BUILD_TYPE:STRING=Release',
  ].join('\n');
  writeFileSync(cachePath, cache);
  assert.deepEqual(nativeConsumer.verifyNetworkProducerToolchain({ materialized, toolchain, layout, binding }).caches, [cachePath]);
  for (const [original, changed] of [
    [`CMAKE_HOME_DIRECTORY:INTERNAL=${root}`, `CMAKE_HOME_DIRECTORY:INTERNAL=${outputRoot}`],
    [`OFSL_OUTPUT_TARGET:STRING=${layout.paths.outputTarget}`, 'OFSL_OUTPUT_TARGET:STRING=linux-x64'],
    [`OFSL_OUTPUT_MODE:STRING=${layout.paths.mode}`, 'OFSL_OUTPUT_MODE:STRING=release'],
  ]) {
    writeFileSync(cachePath, cache.replace(original, changed));
    assert.throws(() => nativeConsumer.verifyNetworkProducerToolchain({ materialized, toolchain, layout, binding }), /身份不一致/u);
  }
  writeFileSync(cachePath, cache);
  writeFileSync(cachePath, cache.replace('OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION:BOOL=ON', 'OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION:BOOL=OFF'));
  assert.throws(() => nativeConsumer.verifyNetworkProducerToolchain({ materialized, toolchain, layout, binding }), /配置身份不一致/u);
  writeFileSync(cachePath, cache);
  assert.throws(() => nativeConsumer.verifyNetworkProducerToolchain({ materialized, toolchain: { ...toolchain, compiler: toolchain.compiler.replace('14.44.35207', '14.36.32532') }, layout, binding }), /toolchain mismatch/u);
  writeFileSync(cachePath, cache.replace('MultiThreaded$<$<CONFIG:Debug>:Debug>', 'MultiThreadedDLL'));
  assert.throws(() => nativeConsumer.verifyNetworkProducerToolchain({ materialized, toolchain, layout, binding }), /configuration mismatch/u);
  writeFileSync(cachePath, cache);
  writeFileSync(producerLibrary, '其他 producer 的库');
  assert.throws(() => nativeConsumer.verifyNetworkProducerToolchain({ materialized, toolchain, layout, binding }), /原字节不一致/u);
});
