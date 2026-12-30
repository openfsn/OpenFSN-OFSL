// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-verification
// 验收 C1-C4：独立 @openfsn/ofsl-network-runtime 拆包、依赖自动拉入、CMake find_dependency 消费及构建 ID/ABI 校验阻断。
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslLayoutPath, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { loadOfslPackagePlan, ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import {
  NETWORK_RUNTIME_ABI_MAJOR,
  nativeBinaryArtifactSpecs,
  networkRuntimeArtifactSpecs,
  resolveNativeArtifactTarget,
} from '../../scripts/native/native-artifact-specs.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment, runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { releaseGitEnvironment } from '../../scripts/release/lib/release-git-environment.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { updatePlatformIndex } from '../../scripts/sdk/component-delivery-index.mjs';
import { buildComponentPackages } from '../../scripts/sdk/component-package-build.mjs';
import { installComponents } from '../../scripts/sdk/install-components.mjs';
import { sha256, slash } from '../../scripts/sdk/versioned-delivery-candidate.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function walkFiles(rootDir) {
  const results = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = resolve(current, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) results.push(slash(relative(rootDir, fullPath)));
    }
  };
  visit(rootDir);
  return results.sort();
}

function readSourceCommit() {
  const res = runReleaseProcess('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, env: releaseGitEnvironment() });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim();
}

function prepareIsolatedNativeBuild(sourceLayout, targetLayout, units) {
  const srcGen = sourceLayout.paths.generated;
  const dstGen = targetLayout.paths.generated;
  const required = [];
  const genUnits = [...new Set(['network_capability', ...units])];
  for (const unit of genUnits) {
    required.push(resolve(srcGen, 'cpp_sdk', unit));
  }
  for (const unit of units) {
    required.push(resolve(srcGen, 'metadata/permission-catalog', `${unit}.json`));
    for (const spec of nativeBinaryArtifactSpecs({ unit, family: 'network' })) {
      required.push(resolveOfslLayoutPath(sourceLayout, spec.path));
    }
  }
  for (const spec of networkRuntimeArtifactSpecs()) {
    required.push(resolveOfslLayoutPath(sourceLayout, spec.path));
  }
  if (required.every((item) => existsSync(item))) {
    for (const unit of genUnits) {
      cpSync(resolve(srcGen, 'cpp_sdk', unit), resolve(dstGen, 'cpp_sdk', unit), { recursive: true });
    }
    for (const unit of units) {
      const cHeaderRel = `cpp/c_api/ofsn_${unit}.h`;
      const cHeaderSrc = existsSync(resolveOfslLayoutPath(sourceLayout, cHeaderRel))
        ? resolveOfslLayoutPath(sourceLayout, cHeaderRel)
        : resolve(repoRoot, cHeaderRel);
      const cHeaderDst = resolveOfslLayoutPath(targetLayout, cHeaderRel);
      mkdirSync(dirname(cHeaderDst), { recursive: true });
      copyFileSync(cHeaderSrc, cHeaderDst);
      const catalogRel = `metadata/permission-catalog/${unit}.json`;
      mkdirSync(dirname(resolve(dstGen, catalogRel)), { recursive: true });
      copyFileSync(resolve(srcGen, catalogRel), resolve(dstGen, catalogRel));
      for (const spec of nativeBinaryArtifactSpecs({ unit, family: 'network' })) {
        const src = resolveOfslLayoutPath(sourceLayout, spec.path);
        const dst = resolveOfslLayoutPath(targetLayout, spec.path);
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(src, dst);
      }
    }
    for (const spec of networkRuntimeArtifactSpecs()) {
      const src = resolveOfslLayoutPath(sourceLayout, spec.path);
      const dst = resolveOfslLayoutPath(targetLayout, spec.path);
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(src, dst);
    }
    return;
  }
  const env = createOfslOutputLayoutEnvironment(targetLayout);
  const common = ['--output-root', targetLayout.paths.outputBaseRoot, '--mode', targetLayout.paths.mode,
    '--output-target', targetLayout.paths.outputTarget, '--candidate-id', targetLayout.paths.candidateId];
  const gen = runReleaseProcess(process.execPath, [
    resolve(repoRoot, 'scripts/generator/generate-from-idl.mjs'),
    '--modules', ['network_capability', ...units].join(','), '--out-dir', targetLayout.paths.outputBaseRoot,
    '--mode', targetLayout.paths.mode, '--output-target', targetLayout.paths.outputTarget, '--candidate-id', targetLayout.paths.candidateId,
  ], { cwd: repoRoot, env, windowsHide: true });
  assert.equal(gen.status, 0, gen.stderr || gen.stdout);
  const native = runReleaseProcess(process.execPath, [
    resolve(repoRoot, 'scripts/native/build-module-native.mjs'),
    '--modules', units.join(','), '--enable-network-native-provider-migration', ...common,
  ], { cwd: repoRoot, env, windowsHide: true });
  assert.equal(native.status, 0, native.stderr || native.stdout);
}

function parseRuntimeImports(vcvars, tcpDllPath, workingDir) {
  const dump = runWithVcvars({
    vcvars,
    cwd: workingDir,
    commands: [`dumpbin /IMPORTS "${tcpDllPath}"`],
    label: 'dumpbin ofsl_network_tcp.dll',
  });
  const lines = dump.stdout.split(/\r?\n/u);
  const runtimeDllName = `ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.dll`.toLowerCase();
  const symbols = [];
  let inRuntimeSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inRuntimeSection) {
      if (trimmed.toLowerCase() === runtimeDllName) inRuntimeSection = true;
      continue;
    }
    if (trimmed === '' && symbols.length > 0) break;
    if (/^[0-9A-Fa-f]+\s+(?:Import|time|Index)/u.test(trimmed) || trimmed.startsWith('Import ')) continue;
    const match = /^[0-9A-Fa-f]+\s+(\S+)$/u.exec(trimmed);
    if (match) symbols.push(match[1]);
  }
  assert.ok(symbols.includes('ofsn_network_runtime_abi_major'), 'TCP DLL 必须导入 ofsn_network_runtime_abi_major');
  assert.ok(symbols.includes('ofsn_network_runtime_build_id'), 'TCP DLL 必须导入 ofsn_network_runtime_build_id');
  return symbols;
}

function buildMismatchedRuntimeDll({ vcvars, dir, symbols, abiMajor, buildId, realDllStem }) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, 'stub.cpp'), [
    '#include <cstdint>',
    'extern "C" {',
    `__declspec(dllexport) std::uint32_t ofsn_network_runtime_abi_major() noexcept { return ${abiMajor}u; }`,
    `__declspec(dllexport) const char* ofsn_network_runtime_build_id() noexcept { return "${buildId}"; }`,
    '}',
    '',
  ].join('\n'), 'utf8');
  const forwarded = symbols
    .filter((sym) => sym !== 'ofsn_network_runtime_abi_major' && sym !== 'ofsn_network_runtime_build_id')
    .map((sym) => `  ${sym} = ${realDllStem}.${sym}`);
  writeFileSync(resolve(dir, 'stub.def'), [
    `LIBRARY ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}`,
    'EXPORTS',
    '  ofsn_network_runtime_abi_major',
    '  ofsn_network_runtime_build_id',
    ...forwarded,
    '',
  ].join('\n'), 'utf8');
  const outDll = resolve(dir, `ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.dll`);
  runWithVcvars({
    vcvars,
    cwd: dir,
    commands: [
      `cl /nologo /std:c++20 /EHsc /O2 /LD stub.cpp /Fe:"${outDll}" /link /DEF:stub.def`,
    ],
    label: `compile mismatched runtime (${buildId})`,
  });
  return outDll;
}

async function runExecutable(command, args, { cwd }) {
  const result = runReleaseProcess(command, args, { cwd });
  return { status: result.status, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') };
}

async function withLoopbackTcpServer(fn) {
  const shared = new Int32Array(new SharedArrayBuffer(4));
  const serverCode = [
    "const net = require('node:net');",
    "const { parentPort, workerData } = require('node:worker_threads');",
    'const counter = new Int32Array(workerData.sab);',
    'const server = net.createServer((socket) => { Atomics.add(counter, 0, 1); socket.end(); });',
    "server.listen(0, '127.0.0.1', () => parentPort.postMessage({ port: server.address().port }));",
    "parentPort.on('message', () => server.close(() => process.exit(0)));",
  ].join('\n');
  const worker = new Worker(serverCode, { eval: true, workerData: { sab: shared.buffer } });
  const port = await new Promise((resolveListen, rejectListen) => {
    worker.once('error', rejectListen);
    worker.once('message', (msg) => resolveListen(msg.port));
  });
  try {
    return await fn({ port, getConnections: () => Atomics.load(shared, 0) });
  } finally {
    worker.postMessage('close');
    await new Promise((resolveExit) => worker.once('exit', () => resolveExit()));
  }
}

test('Network 独立 runtime 拆包在 Windows 隔离安装、CMake 消费与构建 ID 不匹配负例全部闭环', async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows 专属隔离消费方验收仅在 Windows 宿主运行');
    return;
  }
  const taskRoot = mkRepoTempDir(repoRoot, ['net-rt-split'], 'consumer');
  writeFileSync(resolve(taskRoot, 'README.md'), '本目录为 @openfsn/ofsl-network-runtime 拆包隔离消费验收夹具，测试结束后自动清理。\n', 'utf8');
  t.after(() => cleanupRepoTempDir(repoRoot, taskRoot));

  const target = resolveNativeArtifactTarget();
  const sourceLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, mode: 'development', outputTarget: target.outputTarget });
  const deliveryBase = resolve(taskRoot, 'delivery');
  const candidateId = 'net-rt-split-consumer';
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: deliveryBase,
    mode: 'release',
    candidateId,
    outputTarget: target.outputTarget,
  });
  prepareIsolatedNativeBuild(sourceLayout, layout, ['network_tcp', 'network_http']);

  // 1. 分 profile 打包 network_tcp 与 network_http，确认 support:network-runtime 跨 profile 字节完全一致
  const stageTcp = resolve(taskRoot, 'stage-tcp');
  const stageHttp = resolve(taskRoot, 'stage-http');
  mkdirSync(stageTcp, { recursive: true });
  mkdirSync(stageHttp, { recursive: true });
  const packTcp = await buildComponentPackages({
    layout,
    moduleNames: ['network_tcp'],
    stagingRoot: stageTcp,
    packOne: () => {},
    reuseValidatedBuild: true,
  });
  const packHttp = await buildComponentPackages({
    layout,
    moduleNames: ['network_http'],
    compositionName: 'network_http',
    stagingRoot: stageHttp,
    packOne: () => {},
    reuseValidatedBuild: true,
  });

  const tcpRuntimeRow = packTcp.packages.find((row) => row.name === '@openfsn/ofsl-network-runtime');
  const httpRuntimeRow = packHttp.packages.find((row) => row.name === '@openfsn/ofsl-network-runtime');
  assert.ok(tcpRuntimeRow, 'network_tcp Native 打包必须产出 @openfsn/ofsl-network-runtime');
  assert.deepEqual(tcpRuntimeRow, httpRuntimeRow, '多 profile 分别打包出的 @openfsn/ofsl-network-runtime 字节与清单必须完全一致');

  // 确认 Web 计划不包含 @openfsn/ofsl-network-runtime
  const webPlan = loadOfslPackagePlan({ rootDir: repoRoot });
  assert.equal(
    Object.hasOwn(ofslNpmDependencies(webPlan, webPlan.packages['unit:network_tcp']), '@openfsn/ofsl-network-runtime'),
    false,
    'support:network-runtime 不得进入 Web npm 映射',
  );

  // 2. 合并为单一候选交付槽并登记平台索引
  const slotRoot = layout.paths.runRoot;
  mkdirSync(slotRoot, { recursive: true });
  const merged = new Map();
  for (const [stage, rows] of [[stageTcp, packTcp.packages], [stageHttp, packHttp.packages]]) {
    for (const row of rows) {
      if (merged.has(row.name)) continue;
      for (const relPath of [row.root, row.archive.path]) {
        const dst = resolve(slotRoot, relPath);
        mkdirSync(dirname(dst), { recursive: true });
        cpSync(resolve(stage, relPath), dst, { recursive: true });
      }
      merged.set(row.name, row);
    }
  }
  const receipt = {
    schemaVersion: 1,
    kind: 'openfsn-delivery',
    stage: 'candidate',
    target: target.outputTarget,
    version: layout.paths.version,
    candidateId,
    sourceCommit: readSourceCommit(),
    packages: [...merged.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')),
  };
  const receiptPath = resolve(slotRoot, 'delivery-receipt.json');
  writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  const { indexPath } = updatePlatformIndex({ platformRoot: dirname(slotRoot), receiptPath });

  // 3. 隔离消费项目只声明依赖 @openfsn/ofsl-network_tcp，installComponents 必须自动拉入 @openfsn/ofsl-network-runtime
  const consumerRoot = resolve(taskRoot, 'consumer-project');
  mkdirSync(consumerRoot, { recursive: true });
  const consumerConfig = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  consumerConfig.name = '@example/net-rt-consumer';
  consumerConfig.version = '1.0.0';
  consumerConfig.dependencies = { '@openfsn/ofsl-network_tcp': layout.paths.version };
  delete consumerConfig.extensions;
  writeFileSync(resolve(consumerRoot, 'openfsn.package.json'), `${JSON.stringify(consumerConfig, null, 2)}\n`, 'utf8');

  const installed = installComponents({
    projectRoot: consumerRoot,
    indexPath,
    version: layout.paths.version,
    candidateId,
  });
  const installedNames = installed.packages.map((item) => item.name).sort();
  assert.deepEqual(installedNames, ['@openfsn/ofsl-network-runtime', '@openfsn/ofsl-network_tcp']);

  const tcpPkgDir = resolve(consumerRoot, 'openfsn_modules/openfsn/ofsl-network_tcp');
  const runtimePkgDir = resolve(consumerRoot, 'openfsn_modules/openfsn/ofsl-network-runtime');
  const tcpFiles = walkFiles(tcpPkgDir);
  const runtimeFiles = walkFiles(runtimePkgDir);
  assert.equal(tcpFiles.some((file) => /ofsl_network_native_runtime/u.test(file)), false, 'network_tcp 包内不得包含重复 runtime 二进制');
  assert.ok(runtimeFiles.includes(`bin/ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.dll`));
  assert.ok(runtimeFiles.includes(`lib/ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.lib`));
  assert.ok(runtimeFiles.includes('OFSLNetworkRuntimeConfig.cmake'));

  // 4. 隔离 CMake 消费端仅将 ofsl-network_tcp 加入 CMAKE_PREFIX_PATH，通过 find_dependency 兄弟定位 runtime 并执行调用
  const cmakeApp = resolve(taskRoot, 'cmake-consumer');
  mkdirSync(cmakeApp, { recursive: true });
  writeFileSync(resolve(cmakeApp, 'main.cpp'), [
    '#include "ofsn_context.h"',
    '#include "ofsn_network_tcp.h"',
    '#include <cstdint>',
    '#include <cstdio>',
    '#include <cstring>',
    '#include <string>',
    '',
    'int main(int argc, char** argv) {',
    '  if (argc < 2) return 2;',
    '  const std::string port = argv[1];',
    '  const std::string ep = std::string(R"({"address":{"family":1,"scopeId":null,"value":"127.0.0.1"},"port":)") + port + "}";',
    '  const char* perms = R"(["network.tcp.connect"])";',
    '  ofsn_context_t* ctx = nullptr;',
    '  const ofsn_status_t ctxStatus = ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(perms), std::strlen(perms), &ctx);',
    '  if (ctxStatus != OFSN_OK) { std::printf("CTX_ERR %d\\n", static_cast<int>(ctxStatus)); return 3; }',
    '  ofsn_tcp_connect_operation_t* op = nullptr;',
    '  const ofsn_status_t startStatus = ofsn_tcp_connect(ctx, reinterpret_cast<const std::uint8_t*>(ep.data()), ep.size(), nullptr, 0, &op);',
    '  if (startStatus != OFSN_OK) {',
    '    std::printf("START_ERR %d\\n", static_cast<int>(startStatus));',
    '    ofsn_context_destroy(ctx);',
    '    return 4;',
    '  }',
    '  ofsn_network_tcp_operation_state_t state = OFSN_NETWORK_TCP_OPERATION_PENDING;',
    '  while (state == OFSN_NETWORK_TCP_OPERATION_PENDING) {',
    '    const ofsn_status_t pollStatus = ofsn_tcp_connect_operation_poll(op, &state);',
    '    if (pollStatus != OFSN_OK) { std::printf("POLL_ERR %d\\n", static_cast<int>(pollStatus)); return 5; }',
    '  }',
    '  ofsn_tcp_socket_t* sock = nullptr;',
    '  const ofsn_status_t takeStatus = ofsn_tcp_connect_operation_take_socket(op, &sock);',
    '  std::printf("RESULT %d %d\\n", static_cast<int>(state), static_cast<int>(takeStatus));',
    '  if (sock != nullptr) ofsn_tcp_socket_destroy(sock);',
    '  ofsn_tcp_connect_operation_destroy(op);',
    '  ofsn_context_destroy(ctx);',
    '  return takeStatus == OFSN_OK ? 0 : 10;',
    '}',
    '',
  ].join('\n'), 'utf8');
  writeFileSync(resolve(cmakeApp, 'CMakeLists.txt'), [
    'cmake_minimum_required(VERSION 3.21)',
    'project(IsolatedNetworkConsumer LANGUAGES CXX)',
    'set(CMAKE_CXX_STANDARD 20)',
    'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
    `find_package(OFSLTCP ${layout.paths.version} EXACT CONFIG REQUIRED COMPONENTS network_tcp)`,
    'if(NOT TARGET OFSL::network_runtime)',
    '  message(FATAL_ERROR "缺少通过 find_dependency 接入的 OFSL::network_runtime 别名目标")',
    'endif()',
    'add_executable(consumer main.cpp)',
    'target_link_libraries(consumer PRIVATE OFSL::network_tcp)',
    'ofsl_copy_runtime_dependencies(consumer)',
    '',
  ].join('\n'), 'utf8');

  const cmakeTools = resolveCmakeTools({ absolutePaths: true });
  const nativeTools = resolveNativeTools();
  const vcvarsEnv = captureVcvarsEnvironment({ vcvars: nativeTools.vcvars, cwd: taskRoot });
  const cmakeBuildDir = resolve(cmakeApp, 'build');
  const configureArgs = [
    '-S', cmakeApp, '-B', cmakeBuildDir,
    ...(cmakeTools.ninja ? ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${cmakeTools.ninja}`] : []),
    '-DCMAKE_BUILD_TYPE=Release',
    '-DOFSL_LINKAGE=shared',
    `-DCMAKE_PREFIX_PATH=${tcpPkgDir}`,
  ];
  const cfg = runReleaseProcess(cmakeTools.cmake, configureArgs, { cwd: cmakeApp, env: vcvarsEnv, windowsHide: true });
  assert.equal(cfg.status, 0, `${cfg.stdout}\n${cfg.stderr}`);
  const bld = runReleaseProcess(cmakeTools.cmake, ['--build', cmakeBuildDir], { cwd: cmakeApp, env: vcvarsEnv, windowsHide: true });
  assert.equal(bld.status, 0, `${bld.stdout}\n${bld.stderr}`);

  const exePath = resolve(cmakeBuildDir, 'consumer.exe');
  const runtimeDllBesideExe = resolve(cmakeBuildDir, `ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.dll`);
  const tcpDllBesideExe = resolve(cmakeBuildDir, 'ofsl_network_tcp.dll');
  assert.ok(existsSync(exePath), '必须构建出隔离消费端 consumer.exe');
  assert.ok(existsSync(runtimeDllBesideExe), 'ofsl_copy_runtime_dependencies 必须拷贝 runtime DLL 到消费端输出目录');
  assert.ok(existsSync(tcpDllBesideExe), 'ofsl_copy_runtime_dependencies 必须拷贝 ofsl_network_tcp.dll 到消费端输出目录');

  await withLoopbackTcpServer(async ({ port, getConnections }) => {
    const okRun = await runExecutable(exePath, [String(port)], { cwd: cmakeBuildDir });
    assert.equal(okRun.status, 0, `正例消费调用失败：${okRun.stdout}\n${okRun.stderr}`);
    assert.match(okRun.stdout, /^RESULT 1 0\r?\n$/u, `预期 READY+OFSN_OK，实际：${okRun.stdout}`);
    await new Promise((resolveTick) => setTimeout(resolveTick, 50));
    assert.equal(getConnections(), 1, '正例消费端必须真正连接到本地监听端口');

    // 5. 负例验收：替换不匹配 build_id 与不匹配 abi_major 的测试 runtime DLL，必须在首次进入即返回 OFSN_ERR_NOT_SUPPORTED (-5)
    const importedSymbols = parseRuntimeImports(nativeTools.vcvars, tcpDllBesideExe, taskRoot);
    for (const [label, abiMajor, buildId] of [
      ['neg-build-id', NETWORK_RUNTIME_ABI_MAJOR, 'mismatched-build-id-test'],
      ['neg-abi-major', NETWORK_RUNTIME_ABI_MAJOR + 1, 'mismatched-abi-major-test'],
    ]) {
      const negDir = resolve(taskRoot, label);
      mkdirSync(negDir, { recursive: true });
      copyFileSync(exePath, resolve(negDir, 'consumer.exe'));
      copyFileSync(tcpDllBesideExe, resolve(negDir, 'ofsl_network_tcp.dll'));
      copyFileSync(runtimeDllBesideExe, resolve(negDir, 'ofsl_network_native_runtime_real.dll'));
      const stubBuildDir = resolve(taskRoot, `${label}-stub`);
      const stubDll = buildMismatchedRuntimeDll({
        vcvars: nativeTools.vcvars,
        dir: stubBuildDir,
        symbols: importedSymbols,
        abiMajor,
        buildId,
        realDllStem: 'ofsl_network_native_runtime_real',
      });
      copyFileSync(stubDll, resolve(negDir, `ofsl_network_native_runtime_v${NETWORK_RUNTIME_ABI_MAJOR}.dll`));

      const beforeConnections = getConnections();
      const negRun = await runExecutable(resolve(negDir, 'consumer.exe'), [String(port)], { cwd: negDir });
      await new Promise((resolveTick) => setTimeout(resolveTick, 50));
      assert.notEqual(negRun.status, 0, `${label}: 不匹配 runtime 不得静默成功`);
      assert.match(negRun.stdout, /^RESULT 2 -5\r?\n$/u,
        `${label}: 首次进入必须立即返回 OFSN_ERR_NOT_SUPPORTED (-5)，实际：${negRun.stdout}\n${negRun.stderr}`);
      assert.equal(getConnections(), beforeConnections, `${label}: 校验失败时不得发起任何底层连接`);
    }
  });
});
