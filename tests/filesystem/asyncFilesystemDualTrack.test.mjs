// @aiep ofsl-batch4d-async-io-nonblocking-dual-route
// Batch 4D 双轨验收：
// 1. Native 轨道：通用 @ofsl.async 真正 PENDING 非阻塞并发 + A1' HTTP 0039 合同 + filesystem 双路由（PAL+libuv+重解析点拒绝）；
// 2. WASM 轨道：直接加载打包后的生成 JS SDK（@openfsn/ofsl-filesystem）与 @openfsn/ofsl-runtime + filesystem.wasm，
//    实测 Managed R1 非浏览器安全门禁（browser-volatile-fs-v1 拒绝 -5，未授权 R1 拒绝 -9）
//    及 Legacy URI（File.writeAllAsync/readAllAsync，含偏移/EOF/2 MiB 短读/260 KiB 大块/缺文件/权限/appfile 只读拒绝）跨轨一致（P5）。
import assert from 'node:assert/strict';
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { mkRepoTempDir } from '../framework/temp-root.mjs';
import { createHostFixture } from '../runtime/browserAuthorizationHostPage.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');

function findNativePlatformTarget() {
  if (process.platform === 'win32') return 'windows-x64';
  if (process.platform === 'linux') return process.arch === 'arm64' ? 'linux-aarch64' : 'linux-x64';
  throw new Error(`当前宿主平台不支持 Batch 4D Native 测试：${process.platform}/${process.arch}`);
}

function resolveNativeTestLayout(target) {
  const candidateRoot = process.env.OFSL_NATIVE_CANDIDATE_OUTPUT_ROOT;
  if (!candidateRoot) {
    return resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: target });
  }
  return resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot: resolve(candidateRoot),
    mode: 'development',
    candidateId: null,
    outputTarget: target,
  });
}

function createBatch4dNativeWorkDir() {
  const linuxWorkRoot = process.env.OFSL_BATCH4D_LINUX_WORK_ROOT;
  if (process.platform === 'linux' && linuxWorkRoot) {
    assert.ok(isAbsolute(linuxWorkRoot), `OFSL_BATCH4D_LINUX_WORK_ROOT 必须是绝对路径：${linuxWorkRoot}`);
    const normalizedRoot = resolve(linuxWorkRoot);
    assert.notEqual(normalizedRoot, '/', `OFSL_BATCH4D_LINUX_WORK_ROOT 不能为根目录：${normalizedRoot}`);
    mkdirSync(normalizedRoot, { recursive: true });
    const rootStat = lstatSync(normalizedRoot);
    assert.ok(
      rootStat.isDirectory() && !rootStat.isSymbolicLink(),
      `OFSL_BATCH4D_LINUX_WORK_ROOT 不能为符号链接或非目录：${normalizedRoot}`,
    );
    const realRoot = realpathSync(normalizedRoot);
    assert.equal(
      realRoot,
      normalizedRoot,
      `OFSL_BATCH4D_LINUX_WORK_ROOT 解析真实路径后不能存在符号链接重定向：${normalizedRoot} -> ${realRoot}`,
    );
    return mkdtempSync(resolve(realRoot, 'run-'));
  }
  return mkRepoTempDir(repoRoot, ['batch4d-native-dual-route'], 'run');
}

test('Batch 4D Native：通用 @ofsl.async 真正 PENDING 并发 + A1 HTTP 0039 + filesystem 双路由（libuv + 重解析点拒绝）', { timeout: 180_000 }, (t) => {
  const target = findNativePlatformTarget();
  const layout = resolveNativeTestLayout(target);
  const fsLibDir = resolve(layout.paths.libraries, 'native', 'filesystem');
  const fsIoLibDir = resolve(layout.paths.libraries, 'native', 'filesystem_io');
  const httpLibDir = resolve(layout.paths.libraries, 'native', 'network_http');
  const netProviderDir = resolve(layout.paths.libraries, 'native', 'network-providers');
  const fsGenCppSdk = resolve(layout.paths.generated, 'cpp_sdk', 'filesystem_io');
  const configLibDir = resolve(layout.paths.libraries, 'native', 'config');
  const configGenCppSdk = resolve(layout.paths.generated, 'cpp_sdk', 'config');
  const configConsumerEnabled = [
    resolve(configGenCppSdk, 'Config.hpp'),
    resolve(configLibDir, process.platform === 'win32' ? 'ofsl_config_cpp_sdk_static.lib' : 'libofsl_config_cpp_sdk_static.a'),
    resolve(configLibDir, process.platform === 'win32' ? 'ofsl_config.lib' : 'libofsl_config.so'),
    resolve(configLibDir, process.platform === 'win32' ? 'ofsl_config.dll' : 'libofsl_config.so'),
  ].every(existsSync);
  if (process.env.OFSL_NATIVE_CANDIDATE_OUTPUT_ROOT) {
    assert.ok(configConsumerEnabled,
      `候选根缺少同版本 Config Native SDK/Core：${layout.paths.outputBaseRoot}`);
  }
  const catalogPath = resolve(layout.paths.generated, 'metadata', 'permission-catalog', 'filesystem.json');
  assert.ok(existsSync(catalogPath), `缺少 filesystem 权限目录：${catalogPath}`);
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));

  const workDir = createBatch4dNativeWorkDir();
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  writeFileSync(resolve(workDir, 'README.md'), 'Batch 4D Native 临时测试运行目录，测试结束自动清理。\n', 'utf8');

  const isWin = process.platform === 'win32';
  const linuxNetworkRuntimeAvailable = process.platform === 'linux'
    && existsSync(resolve(httpLibDir, 'libofsl_network_native_runtime_v1.so.1'));
  const copyBin = (dir, name) => {
    const src = resolve(dir, name);
    assert.ok(existsSync(src), `缺少构建产物：${src}`);
    copyFileSync(src, resolve(workDir, name));
  };
  if (isWin) {
    copyBin(fsLibDir, 'ofsl_filesystem.dll');
    copyBin(httpLibDir, 'ofsl_network_http.dll');
    if (configConsumerEnabled) copyBin(configLibDir, 'ofsl_config.dll');
    if (existsSync(resolve(netProviderDir, 'ofsl_network_native_runtime_v1.dll'))) {
      copyBin(netProviderDir, 'ofsl_network_native_runtime_v1.dll');
    } else if (existsSync(resolve(httpLibDir, 'ofsl_network_native_runtime_v1.dll'))) {
      copyBin(httpLibDir, 'ofsl_network_native_runtime_v1.dll');
    }
  } else {
    copyBin(fsLibDir, 'libofsl_filesystem.so');
    copyBin(httpLibDir, 'libofsl_network_http.so');
    if (linuxNetworkRuntimeAvailable) copyBin(httpLibDir, 'libofsl_network_native_runtime_v1.so.1');
    if (configConsumerEnabled) copyBin(configLibDir, 'libofsl_config.so');
  }

  const linkLibraries = isWin
    ? [
        resolve(fsIoLibDir, 'ofsl_filesystem_io_cpp_sdk_static.lib'),
        resolve(fsLibDir, 'ofsl_filesystem.lib'),
        resolve(httpLibDir, 'ofsl_network_http.lib'),
        ...(configConsumerEnabled ? [
          resolve(configLibDir, 'ofsl_config_cpp_sdk_static.lib'),
          resolve(configLibDir, 'ofsl_config.lib'),
        ] : []),
        'ws2_32.lib',
      ]
    : [
        resolve(fsIoLibDir, 'libofsl_filesystem_io_cpp_sdk_static.a'),
        resolve(workDir, 'libofsl_filesystem.so'),
        resolve(workDir, 'libofsl_network_http.so'),
        ...(linuxNetworkRuntimeAvailable ? [resolve(workDir, 'libofsl_network_native_runtime_v1.so.1')] : []),
        ...(configConsumerEnabled ? [
          resolve(configLibDir, 'libofsl_config_cpp_sdk_static.a'),
          resolve(workDir, 'libofsl_config.so'),
        ] : []),
      ];

  const managedRoot = resolve(workDir, 'managed-root');
  const legacyRoot = resolve(workDir, 'temp', 'legacy-root');
  mkdirSync(managedRoot, { recursive: true });
  mkdirSync(legacyRoot, { recursive: true });

  const childEnv = {
    ...process.env,
    OFSL_FILESYSTEM_PROVIDER_ROOT: legacyRoot,
    ...(isWin ? {} : { LD_LIBRARY_PATH: [workDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') }),
  };

  const result = runNativeFixture({
    cwd: workDir,
    sources: [
      resolve(repoRoot, 'tests/filesystem/native/asyncFilesystemAndNonblocking.cpp'),
      ...(configConsumerEnabled
        ? [resolve(repoRoot, 'tests/config/native/filesystemConfigConsumer.cpp')]
        : []),
    ],
    includeDirectories: [
      fsGenCppSdk,
      ...(configConsumerEnabled ? [
        configGenCppSdk,
        resolve(layout.paths.outputBaseRoot, 'cpp', 'c_api'),
      ] : []),
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
      resolve(repoRoot, 'cpp/core/ofstd'),
    ],
    output: resolve(workDir, isWin ? 'batch4d_native.exe' : 'batch4d_native'),
    linkLibraries,
    env: childEnv,
    runArguments: [managedRoot, legacyRoot, catalog.compatibilityId],
    label: 'Batch 4D Native 异步与 HTTP 合同实测',
    compileTimeout: 120_000,
    runTimeout: 60_000,
  });

  assert.equal(result.compile.status, 0, `编译失败：\n${result.compile.stdout}\n${result.compile.stderr}`);
  assert.equal(result.run?.status, 0, `运行失败：\n${result.run?.stdout}\n${result.run?.stderr}`);
  assert.match(result.run.stdout, /GENERIC-ASYNC-CONCURRENT-PENDING/u);
  assert.match(result.run.stdout, /GENERIC-ASYNC-INFLIGHT-CANCEL/u);
  assert.match(result.run.stdout, /GENERIC-ASYNC-INFLIGHT-DESTROY-DETACH/u);
  assert.match(result.run.stdout, /GENERIC-ASYNC-INFLIGHT-DESTROY-RESOURCE-BOUND/u);
  assert.match(result.run.stdout, /HTTP-0039-BINARY200-AND-MULTI-HEADERS/u);
  assert.match(result.run.stdout, /HTTP-0039-404-NOT-TRANSPORT-ERROR/u);
  assert.match(result.run.stdout, /HTTP-0039-TIMEOUT-AND-TRANSPORT-ERROR/u);
  assert.match(result.run.stdout, /FILESYSTEM-MANAGED-R1-ASYNC-DUAL-OFFSET-BIG-CONCURRENT-REPARSE-ERRORS/u);
  if (configConsumerEnabled) {
    assert.match(result.run.stdout, /CONFIG-FILESYSTEM-MANAGED-READ-ALLOW-DENY-PARSE-BUDGET-ATOMIC/u);
  }
  assert.match(result.run.stdout, /FILESYSTEM-LEGACY-URI-ASYNC-OSFILE-REPARSE-AND-MEMORY/u);
  assert.match(result.run.stdout, /BATCH4D_NATIVE_ALL_GREEN/u);
  if (result.run.stdout.trim()) {
    t.diagnostic(result.run.stdout.trim());
  }
});

test('Batch 4D WASM + 生成 JS SDK：Managed R1 与 Legacy URI 双路由跨轨一致（P5）', { timeout: 120_000 }, async (t) => {
  const webLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'web' });
  const pkgRoot = resolve(webLayout.paths.runRoot, 'openfsn_modules', 'openfsn', 'ofsl-filesystem');
  const runtimePkgRoot = resolve(webLayout.paths.runRoot, 'openfsn_modules', 'openfsn', 'ofsl-runtime');
  const catalogPath = resolve(pkgRoot, 'metadata', 'permission-catalog', 'filesystem.json');
  assert.ok(existsSync(resolve(pkgRoot, 'js', 'Filesystem.js')), `缺少已打包 Web JS SDK：${pkgRoot}`);
  assert.ok(existsSync(resolve(pkgRoot, 'wasm', 'filesystem.wasm')), `缺少 Web WASM 产物：${pkgRoot}`);
  assert.ok(existsSync(resolve(runtimePkgRoot, 'js', 'index.js')), `缺少 Web runtime 包：${runtimePkgRoot}`);
  assert.ok(existsSync(catalogPath), `缺少 Web 权限目录：${catalogPath}`);
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));

  // 在本仓 temp 隔离目录装配 node_modules/@openfsn/{ofsl-filesystem,ofsl-runtime}，直接经生成 JS SDK 驱动真实 WASM。
  const stageDir = mkRepoTempDir(repoRoot, ['batch4d-wasm-dual-route'], 'stage');
  t.after(() => rmSync(stageDir, { recursive: true, force: true }));
  writeFileSync(resolve(stageDir, 'README.md'), 'Batch 4D WASM 生成 JS SDK 临时装配目录，测试结束自动清理。\n', 'utf8');
  const stagedFs = resolve(stageDir, 'node_modules', '@openfsn', 'ofsl-filesystem');
  const stagedRuntime = resolve(stageDir, 'node_modules', '@openfsn', 'ofsl-runtime');
  mkdirSync(resolve(stageDir, 'node_modules', '@openfsn'), { recursive: true });
  cpSync(pkgRoot, stagedFs, { recursive: true });
  cpSync(runtimePkgRoot, stagedRuntime, { recursive: true });

  const { default: factory } = await import(pathToFileURL(resolve(stagedFs, 'wasm', 'filesystem.wasm.js')).href);
  const { configureOfslRuntime, loadOfslWasm } = await import(
    pathToFileURL(resolve(stagedRuntime, 'js', 'index.js')).href,
  );
  const { File } = await import(pathToFileURL(resolve(stagedFs, 'js', 'Filesystem.js')).href);

  const instance = await factory({ wasmBinary: readFileSync(resolve(stagedFs, 'wasm', 'filesystem.wasm')) });
  configureOfslRuntime({ moduleFactories: { filesystem: () => instance } });
  const wasm = await loadOfslWasm('filesystem');
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const expectErrorCode = async (expected, action, label) => {
    try {
      await action();
      assert.fail(`${label} 未抛出预期错误 ${expected}`);
    } catch (error) {
      assert.equal(error.code, expected, `${label} 预期错误码=${expected} 实际=${error.code} (${error.message})`);
    }
  };

  // 1) WASM Managed R1 路由：在 Node 非浏览器环境下严守安全门禁（不伪造 globalThis.window），
  //    核实 browser-volatile-fs-v1 fail-closed（-5），且生成 JS SDK 的 File.writeAsync/readAsync 对非法 owner/context 拒绝（-9）。
  const host = createHostFixture(instance);
  const fixture = host.create();
  assert.equal(typeof globalThis.window, 'undefined', 'Node 环境不得伪造 window 全局对象');
  assert.equal(fixture.status, -5, '非浏览器环境创建 browser-volatile-fs-v1 必须返回 -5 OFSN_ERR_NOT_SUPPORTED');
  host.free();

  const emptyManagedCtx = await wasm.createContext(['filesystem.grant_valid']);
  const dummyOwner = new Uint8Array(32);
  await expectErrorCode(-9, () => File.readAsync(emptyManagedCtx, dummyOwner, { uri: 'datafile://root/async-r1.bin', offset: 0n, length: null }), 'WASM R1 非受管 context 读拒绝');
  await expectErrorCode(-9, () => File.writeAsync(emptyManagedCtx, dummyOwner, { uri: 'datafile://root/async-r1.bin', offset: 0n, truncate: true }, enc.encode('x')), 'WASM R1 非受管 context 写拒绝');
  await emptyManagedCtx.destroy();

  // 2) WASM Legacy URI 路由（经打包生成 JS SDK File.writeAllAsync/readAllAsync 驱动真实 filesystem.wasm）
  const legacyAllowed = await wasm.createContext([
    'filesystem.grant_valid',
    'filesystem.read',
    'filesystem.write',
    'filesystem.scheme.datafile',
    'filesystem.scheme.appfile',
    'filesystem.grant.datafile.read:datafile://app/private',
    'filesystem.grant.datafile.write:datafile://app/private',
    'filesystem.grant.appfile.write:appfile://app/readonly',
  ]);
  const legacyDenied = await wasm.createContext(['filesystem.grant_valid']);
  const legacyUri = 'datafile://app/private/wasm-legacy.bin';
  assert.equal(await File.writeAllAsync(legacyAllowed, { uri: legacyUri, offset: 0n, truncate: true }, enc.encode('0123456789')), 10n);
  assert.equal(await File.writeAllAsync(legacyAllowed, { uri: legacyUri, offset: 4n, truncate: false }, enc.encode('ABC')), 3n);
  assert.equal(dec.decode(await File.readAllAsync(legacyAllowed, { uri: legacyUri, offset: 0n, length: null })), '0123ABC789');
  assert.equal(dec.decode(await File.readAllAsync(legacyAllowed, { uri: legacyUri, offset: 2n, length: 5n })), '23ABC');
  assert.equal(dec.decode(await File.readAllAsync(legacyAllowed, { uri: legacyUri, offset: 7n, length: 100n })), '789');
  assert.equal(dec.decode(await File.readAllAsync(legacyAllowed, { uri: legacyUri, offset: 0n, length: 2097152n })), '0123ABC789');
  assert.equal((await File.readAllAsync(legacyAllowed, { uri: legacyUri, offset: 0n, length: 0n })).byteLength, 0);
  assert.equal((await File.readAllAsync(legacyAllowed, { uri: legacyUri, offset: 999n, length: 10n })).byteLength, 0);

  const big = new Uint8Array(260 * 1024 + 37);
  for (let i = 0; i < big.length; ++i) big[i] = (i * 131 + 17) & 0xff;
  const legacyBigUri = 'datafile://app/private/wasm-legacy-big.bin';
  assert.equal(await File.writeAllAsync(legacyAllowed, { uri: legacyBigUri, offset: 0n, truncate: true }, big), BigInt(big.length));
  const legacyBigOut = await File.readAllAsync(legacyAllowed, { uri: legacyBigUri, offset: 0n, length: null });
  assert.equal(legacyBigOut.byteLength, big.length);
  for (let i = 0; i < big.length; ++i) {
    if (legacyBigOut[i] !== big[i]) assert.fail(`WASM Legacy 大块字节不符 index=${i}`);
  }

  await expectErrorCode(-8001, () => File.readAllAsync(legacyAllowed, { uri: 'datafile://app/private/missing.bin', offset: 0n, length: null }), 'WASM Legacy 缺文件');
  await expectErrorCode(-9, () => File.readAllAsync(legacyDenied, { uri: legacyUri, offset: 0n, length: null }), 'WASM Legacy 权限拒绝');
  await expectErrorCode(-9, () => File.writeAllAsync(legacyAllowed, { uri: 'appfile://app/readonly/test.txt', offset: 0n, truncate: true }, enc.encode('x')), 'WASM Legacy appfile 只读拒绝');
  await legacyAllowed.destroy();
  await legacyDenied.destroy();
});
