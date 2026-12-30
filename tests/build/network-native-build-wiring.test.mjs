import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { nativeBuildArgumentsFor } from '../../scripts/sdk/pack.mjs';
import { resolveNativeCmakeBuildTimeout } from '../../scripts/native/native-build-timeout.mjs';
import { buildWasm } from '../../scripts/wasm/build-module-wasm.mjs';
import {
  createOfslOutputLayoutEnvironment,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { cleanupRepoTempDir, mkRepoTempDirIn } from '../framework/temp-root.mjs';
import * as networkNativeCmake from '../modules/network/native-cmake.mjs';

const {
  networkNativeBuildArguments,
  networkNativeTestTimeout,
  reclaimStaleNetworkBuildLock,
  withNetworkBuildLock,
} = networkNativeCmake;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rootCmake = readFileSync(resolve(root, 'CMakeLists.txt'), 'utf8');
const nativeBuildScript = readFileSync(resolve(root, 'scripts', 'native', 'build-module-native.mjs'), 'utf8');
const primaryModuleCmake = readFileSync(resolve(root, 'cmake', 'ofsl-module.cmake'), 'utf8');
const networkNativeTargetsCmake = readFileSync(
  resolve(root, 'cmake', 'ofsl-network-native-targets.cmake'), 'utf8');
const nativeModuleCmake = readFileSync(resolve(root, 'cmake', 'ofsl-native-module.cmake'), 'utf8');
const nativePlanCmake = readFileSync(resolve(root, 'cmake', 'ofsl-native-plan.cmake'), 'utf8');
const networkNativeHelper = readFileSync(resolve(root, 'tests', 'modules', 'network', 'native-cmake.mjs'), 'utf8');
const networkNativeHelperUrl = pathToFileURL(resolve(root, 'tests', 'modules', 'network', 'native-cmake.mjs')).href;
const moduleCmake = [
  primaryModuleCmake,
  networkNativeTargetsCmake,
  nativeModuleCmake,
  nativePlanCmake,
].join('\n');

test('SDK pack 与 Network Native 测试调用方都显式启用 Provider migration', () => {
  assert.deepEqual(nativeBuildArgumentsFor('network_http'), [
    '--module', 'network_http', '--enable-network-native-provider-migration',
  ]);
  assert.deepEqual(nativeBuildArgumentsFor('network_server'), [
    '--module', 'network_server', '--enable-network-native-provider-migration',
  ]);
  assert.deepEqual(nativeBuildArgumentsFor('crypto'), ['--module', 'crypto']);
  assert.deepEqual(networkNativeBuildArguments('network_udp'), [
    '--module', 'network_udp',
    '--enable-network-native-provider-migration',
  ]);
});

test('Network Native 消费方只运行当前绑定 Output 的指定 target', (t) => {
  const tempRoot = resolve(process.env.OFSL_COVERAGE_TEMP_ROOT || resolve(root, 'temp'), 'network-native-output-layout');
  const fixtureRoot = mkRepoTempDirIn(root, tempRoot, 'consumer');
  writeFileSync(resolve(fixtureRoot, 'README.md'), '本目录由 Network Output 布局回归创建，仅存放隔离进程夹具。\n', 'utf8');
  t.after(() => cleanupRepoTempDir(root, fixtureRoot));
  const firstLayout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: resolve(fixtureRoot, 'first') });
  const secondLayout = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: resolve(fixtureRoot, 'second') });
  const environment = createOfslOutputLayoutEnvironment(firstLayout);
  assert.equal(networkNativeCmake.networkNativeBuildEnvironment(60_000, environment).OPENFSN_OFSL_OUTPUT_LAYOUT,
    environment.OPENFSN_OFSL_OUTPUT_LAYOUT, 'Native builder 必须继承同一 Output 布局绑定');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const executable = resolve(firstLayout.paths.libraries, 'native', 'network_probe', `network_probe_resource_test${suffix}`);
  mkdirSync(dirname(executable), { recursive: true });
  copyFileSync(process.execPath, executable);
  const probe = [
    `import { networkNativeExecutable } from ${JSON.stringify(networkNativeHelperUrl)};`,
    "import { spawnSync } from 'node:child_process';",
    "const executable = networkNativeExecutable('network_probe', 'resource_test');",
    "const result = spawnSync(executable, ['--eval', 'process.stdout.write(JSON.stringify({ executable: process.execPath, cwd: process.cwd() }))'], { encoding: 'utf8', shell: false, windowsHide: true, timeout: 5000 });",
    'process.stdout.write(JSON.stringify({ executable, status: result.status, error: result.error?.code, output: result.stdout }));',
  ].join('\n');
  const runProbe = (layout) => spawnSync(process.execPath, ['--input-type=module', '--eval', probe], {
    cwd: root,
    env: createOfslOutputLayoutEnvironment(layout),
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout: 10_000,
  });
  const first = runProbe(firstLayout);
  assert.equal(first.status, 0, first.stderr);
  const firstResult = JSON.parse(first.stdout);
  assert.equal(firstResult.executable, executable);
  assert.equal(firstResult.status, 0, JSON.stringify(firstResult));
  assert.deepEqual(JSON.parse(firstResult.output), { executable, cwd: root });
  const second = runProbe(secondLayout);
  assert.equal(second.status, 0, second.stderr);
  const secondResult = JSON.parse(second.stdout);
  assert.equal(secondResult.executable,
    resolve(secondLayout.paths.libraries, 'native', 'network_probe', `network_probe_resource_test${suffix}`));
  assert.equal(secondResult.error, 'ENOENT', '另一 Output 缺少产物时不得复用前一 Output 或 Source 产物');
});

test('Native CMake 不再暴露已删除 SDK 的 addon 或 JNI target 配置入口', () => {
  assert.doesNotMatch(rootCmake, /OFSL_BUILD_NODE_ADDON|Node_(?:EXECUTABLE|INCLUDE_DIR|LIBRARY)|node_api\.h|NAPI_VERSION/u);
  assert.doesNotMatch(rootCmake, /OFSL_BUILD_JAVA_JNI|JAVA_HOME|find_package\(JNI\)/u);
  assert.doesNotMatch(nativeModuleCmake, /ofsl_(?:\$\{module_name\}|foundation)_node|addon\.cc|NAPI_VERSION|SUFFIX ".node"/u);
  assert.doesNotMatch(nativeModuleCmake, /dist\/java|jni\.cc|OFSL_BUILD_JAVA_JNI|ofsl_(?:\$\{module_name\}|foundation)_jni|JNI_INCLUDE_DIRS/u);
  assert.doesNotMatch(nativeBuildScript, /Node_EXECUTABLE|OFSL_BUILD_NODE_ADDON|nodeAddon|copyNodePrebuild|\.node\b/u);
});

test('WASM 与 OFSTD 构建入口不再传递已删除的 Java JNI CMake 选项', () => {
  const wasmBuildScript = readFileSync(resolve(root, 'scripts', 'wasm', 'build-module-wasm.mjs'), 'utf8');
  const activeNativeDrivers = readFileSync(resolve(root, 'tests', 'ofstd', 'check-active-native-drivers-v2.mjs'), 'utf8');

  assert.doesNotMatch(wasmBuildScript, /OFSL_BUILD_JAVA_JNI/u);
  assert.doesNotMatch(activeNativeDrivers, /OFSL_BUILD_JAVA_JNI/u);
});

test('WASM CMake 模块导入不启动 CLI 构建', () => {
  const builderUrl = pathToFileURL(resolve(root, 'scripts/wasm/build-module-wasm.mjs')).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval',
    `import ${JSON.stringify(builderUrl)}; console.log('wasm-import-only');`], {
    cwd: root, encoding: 'utf8', shell: false, timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'wasm-import-only');
});

test('WASM CMake 将既有并发环境值实际传入构建 argv', () => {
  for (const [value, expected] of [['2', '2'], [' 4 ', '4'], ['0002', '2']]) {
    const call = captureWasmBuild({ CMAKE_BUILD_PARALLEL_LEVEL: value });
    assert.deepEqual(call.args, ['--build', call.buildDir, '--target', 'ofsl_crypto_wasm', '--parallel', expected]);
    assert.equal(call.env.CMAKE_BUILD_PARALLEL_LEVEL, value);
    assert.equal(call.label, 'build wasm CMake target');
  }
});

test('WASM CMake 未设并发值时保留默认、force 和 NMake 行为', () => {
  for (const env of [{}, { CMAKE_BUILD_PARALLEL_LEVEL: '' }, { CMAKE_BUILD_PARALLEL_LEVEL: ' ' }]) {
    const call = captureWasmBuild(env);
    assert.deepEqual(call.args, ['--build', call.buildDir, '--target', 'ofsl_crypto_wasm', '--parallel']);
  }
  const forced = captureWasmBuild({}, { force: true });
  assert.deepEqual(forced.args, ['--build', forced.buildDir, '--target', 'ofsl_crypto_wasm', '--parallel', '--clean-first']);
  const nmake = captureWasmBuild({ CMAKE_BUILD_PARALLEL_LEVEL: '2' }, { generator: 'NMake Makefiles' });
  assert.deepEqual(nmake.args, ['--build', nmake.buildDir, '--target', 'ofsl_crypto_wasm']);
});

test('WASM CMake 拒绝无效并发值且不启动执行器', () => {
  for (const value of ['0', '-1', '1.5', '2x', 'Infinity', '1e2', '9007199254740992']) {
    const calls = [];
    assert.throws(() => captureWasmBuild({ CMAKE_BUILD_PARALLEL_LEVEL: value }, {}, calls),
      /CMAKE_BUILD_PARALLEL_LEVEL.*必须是正整数/u, value);
    assert.equal(calls.length, 0, '无效并发值不得启动 CMake');
  }
});

function captureWasmBuild(env, overrides = {}, calls = []) {
  const buildDir = resolve(process.env.OFSL_COVERAGE_TEMP_ROOT || resolve(root, 'temp'), 'wasm-build-argument-probe');
  buildWasm({
    cmakeTools: { cmake: '__ofsl_cmake_must_not_run__' }, emsdk: { env }, nativeTools: null,
    generator: 'Ninja', wasmBuildDir: buildDir, moduleNames: ['crypto'], force: false, ...overrides,
  }, (command, args, environment, nativeTools, generator, label) => {
    calls.push({ command, args, env: environment, nativeTools, generator, label, buildDir });
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, '__ofsl_cmake_must_not_run__');
  return calls[0];
}

test('Native build wrapper 不保留 frozen target 透传或已退役的 Node 参数集合', () => {
  assert.doesNotMatch(nativeBuildScript, /includeFrozen|--include-frozen|skip-node-addon|skip-node-prebuild-copy/u);
});

test('Network Native 构建锁只回收孤儿锁并保留活跃 owner', (t) => {
  const tempRoot = resolve(root, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(resolve(tempRoot, 'network-native-lock-test-'));
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

  const liveLock = resolve(fixtureRoot, 'live');
  mkdirSync(liveLock);
  writeFileSync(resolve(liveLock, 'owner.json'), `${JSON.stringify({ pid: process.pid })}\n`, 'utf8');
  assert.equal(reclaimStaleNetworkBuildLock(liveLock), false);
  assert.equal(existsSync(liveLock), true);

  const deadLock = resolve(fixtureRoot, 'dead');
  mkdirSync(deadLock);
  writeFileSync(resolve(deadLock, 'owner.json'), `${JSON.stringify({ pid: 2_147_483_647 })}\n`, 'utf8');
  assert.equal(reclaimStaleNetworkBuildLock(deadLock), true);
  assert.equal(existsSync(deadLock), false);

  const legacyLock = resolve(fixtureRoot, 'legacy');
  mkdirSync(legacyLock);
  assert.equal(reclaimStaleNetworkBuildLock(legacyLock, Date.now() + 11_000), true);
  assert.equal(existsSync(legacyLock), false);

  const reusedPidLock = resolve(fixtureRoot, 'reused-pid');
  mkdirSync(reusedPidLock);
  writeFileSync(resolve(reusedPidLock, 'owner.json'), `${JSON.stringify({
    pid: process.pid,
    processStartIdentity: 'previous-process',
    token: 'previous-owner',
  })}\n`, 'utf8');
  assert.equal(reclaimStaleNetworkBuildLock(reusedPidLock, Date.now(), {
    readProcessStartIdentity: () => 'current-process',
  }), true, 'PID 被新进程复用后必须按进程启动身份回收旧锁');
  assert.equal(existsSync(reusedPidLock), false);
});

test('Network Native owner 创建与 live check 使用同一 OS 进程身份源', (t) => {
  const tempRoot = resolve(root, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(resolve(tempRoot, 'network-native-lock-identity-test-'));
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

  const lockPath = resolve(fixtureRoot, 'exact-identity');
  withNetworkBuildLock('network_test', 100, () => {
    const owner = JSON.parse(readFileSync(resolve(lockPath, 'owner.json'), 'utf8'));
    assert.equal(owner.processStartIdentity, 'os-exact-identity');
    assert.equal(reclaimStaleNetworkBuildLock(lockPath, Date.now(), {
      readProcessStartIdentity: () => 'os-exact-identity',
    }), false, '同一 OS 身份必须保留活跃 owner');
  }, {
    lockPath,
    readProcessStartIdentity: () => 'os-exact-identity',
  });
  assert.doesNotMatch(networkNativeHelper, /Date\.now\(\)\s*-\s*process\.uptime/u,
    'owner 身份不得再由墙钟与 uptime 估算');
});

test('Network Native owner 身份读取失败时保守保留活锁', (t) => {
  const tempRoot = resolve(root, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(resolve(tempRoot, 'network-native-lock-unknown-identity-test-'));
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

  const lockPath = resolve(fixtureRoot, 'unknown-identity');
  withNetworkBuildLock('network_test', 100, () => {
    const owner = JSON.parse(readFileSync(resolve(lockPath, 'owner.json'), 'utf8'));
    assert.equal(owner.processStartIdentity, null);
    assert.equal(reclaimStaleNetworkBuildLock(lockPath, Date.now(), {
      readProcessStartIdentity: () => 'later-readable-identity',
    }), false, '创建时无法取得身份的活锁不得被猜测回收');
  }, {
    lockPath,
    readProcessStartIdentity: () => {
      throw new Error('fixture identity failure');
    },
  });
});

test('Network Native 构建锁并发串行且不删除其他 owner 的锁', async (t) => {
  const tempRoot = resolve(root, 'temp');
  mkdirSync(tempRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(resolve(tempRoot, 'network-native-lock-concurrency-test-'));
  t.after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

  const lockPath = resolve(fixtureRoot, 'lock');
  const eventsPath = resolve(fixtureRoot, 'events.log');
  const childSource = (label, holdMs) => [
    "import { appendFileSync } from 'node:fs';",
    `import { withNetworkBuildLock } from ${JSON.stringify(networkNativeHelperUrl)};`,
    `withNetworkBuildLock('network_test', 15_000, () => {`,
    `  appendFileSync(${JSON.stringify(eventsPath)}, ${JSON.stringify(`${label} acquired\n`)}, 'utf8');`,
    `  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${holdMs});`,
    `}, { lockPath: ${JSON.stringify(lockPath)}, readProcessStartIdentity: () => 'fixture-process' });`,
    `appendFileSync(${JSON.stringify(eventsPath)}, ${JSON.stringify(`${label} released\n`)}, 'utf8');`,
  ].join('\n');
  const launch = (label, holdMs) => new Promise((resolveChild, rejectChild) => {
    const child = spawn(process.execPath, [
      '--input-type=module', '--eval', childSource(label, holdMs),
    ], {
      cwd: root,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', rejectChild);
    child.once('close', (status, signal) => resolveChild({ status, signal, stdout, stderr }));
  });
  const waitForEvent = async (event) => {
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
      if (existsSync(eventsPath) && readFileSync(eventsPath, 'utf8').includes(event)) return;
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 10));
    }
    throw new Error(`等待锁测试事件超时：${event}`);
  };

  const first = launch('first', 6_000);
  await waitForEvent('first acquired');
  const second = launch('second', 20);
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 75));
  assert.doesNotMatch(readFileSync(eventsPath, 'utf8'), /second acquired/u,
    '第二个进程必须等待第一个 owner 释放锁');
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(firstResult.status, 0, firstResult.stderr);
  assert.equal(secondResult.status, 0, secondResult.stderr);
  assert.deepEqual(readFileSync(eventsPath, 'utf8').trim().split('\n'), [
    'first acquired', 'first released', 'second acquired', 'second released',
  ]);

  const ownerSwapLock = resolve(fixtureRoot, 'owner-swap');
  withNetworkBuildLock('network_test', 100, () => {
    const acquiredOwner = JSON.parse(readFileSync(resolve(ownerSwapLock, 'owner.json'), 'utf8'));
    assert.equal(acquiredOwner.pid, process.pid);
    assert.equal(acquiredOwner.processStartIdentity, 'fixture-process');
    assert.match(acquiredOwner.token, /^[0-9a-f-]{36}$/u);
    writeFileSync(resolve(ownerSwapLock, 'owner.json'), `${JSON.stringify({
      pid: process.pid,
      processStartIdentity: 'foreign-process',
      token: 'foreign-owner',
    })}\n`, 'utf8');
  }, { lockPath: ownerSwapLock, readProcessStartIdentity: () => 'fixture-process' });
  assert.equal(existsSync(ownerSwapLock), true, '同 PID 下 owner 身份变化后当前进程不得删除其他 owner 的锁');
  rmSync(ownerSwapLock, { recursive: true, force: true });
});

test('Network Native 显式构建预算覆盖子构建进程继承的较小环境预算', () => {
  assert.equal(typeof networkNativeCmake.networkNativeBuildEnvironment, 'function');
  assert.deepEqual(networkNativeCmake.networkNativeBuildEnvironment(600_000, {
    OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS: '1000',
    OFSL_TEST_SENTINEL: 'preserved',
  }), {
    OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS: '600000',
    OFSL_TEST_SENTINEL: 'preserved',
  });
  assert.match(networkNativeHelper, /env: networkNativeBuildEnvironment\(budget\.buildTimeoutMs\)/u,
    '父级显式预算必须实际传入 build-module-native 子进程');
});

test('Network Native focused 总预算复用环境解析的构建预算 SSOT', () => {
  const configuredBuildTimeout = resolveNativeCmakeBuildTimeout();
  assert.equal(networkNativeTestTimeout(300_000), configuredBuildTimeout * 2 + 305_000);
  assert.equal(networkNativeTestTimeout(300_000, 600_000), 1_505_000);
  assert.throws(() => networkNativeTestTimeout(0), /必须是正整数毫秒值/u);
  assert.throws(() => networkNativeTestTimeout(300_000, 0), /构建预算必须是正整数毫秒值/u);
  const override = spawnSync(process.execPath, [
    '--input-type=module', '--eval', [
      `import { networkNativeTestTimeout } from ${JSON.stringify(networkNativeHelperUrl)};`,
      'process.stdout.write(String(networkNativeTestTimeout(300000)));',
    ].join('\n'),
  ], {
    cwd: root,
    env: { ...process.env, OPENFSN_NATIVE_CMAKE_BUILD_TIMEOUT_MS: '600000' },
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(override.status, 0, override.stderr);
  assert.equal(override.stdout, '1505000');
  assert.match(networkNativeHelper, /resolveNativeCmakeBuildTimeout\(\)/u);
  assert.match(networkNativeHelper, /lockWaitTimeoutMs: buildTimeoutMs/u);
  assert.doesNotMatch(networkNativeHelper, /Math\.max\(timeout \* 4, 900_000\)/u);
  assert.doesNotMatch(networkNativeHelper, /240_000/u);
});

test('Native Provider CMake 只链接受管源码归档与 OS ABI 依赖', () => {
  assert.match(moduleCmake,
    /ofsl_add_network_provider_wrapper\(libuv uv_a\)[\s\S]*?if\(WIN32\)[\s\S]*?target_link_libraries\(ofsl_network_libuv INTERFACE dbghelp\)/u,
    'libuv 的 OFSL wrapper 必须转交 Windows DbgHelp ABI');
  assert.doesNotMatch(moduleCmake,
    /target_link_libraries\(uv_a (?:PUBLIC|PRIVATE|INTERFACE) dbghelp\)/u,
    '上游 uv_a 已使用 plain signature，OFSL 不得向其混入 keyword signature');
  assert.doesNotMatch(rootCmake, /third_party\/mbedtls/u,
    '活动 CMake 构链不得再引入 mbedTLS');
  assert.doesNotMatch(moduleCmake, /ofsl_network_civetweb|civetweb_SOURCE_DIR/u,
    '活动 CMake 构链不得再引入 CivetWeb');
  assert.match(moduleCmake,
    /set\(CURL_USE_OPENSSL ON[\s\S]*?set\(CURL_USE_MBEDTLS OFF[\s\S]*?set\(ENABLE_WEBSOCKETS ON[\s\S]*?set\(ENABLE_UNIX_SOCKETS ON[\s\S]*?set\(CURL_USE_UNIX_SOCKETS ON[\s\S]*?set\(CURL_USE_SCHANNEL OFF[\s\S]*?set\(CURL_USE_SECTRANSP OFF[\s\S]*?set\(CURL_USE_BEARSSL OFF[\s\S]*?set\(CURL_USE_WOLFSSL OFF[\s\S]*?set\(CURL_USE_GNUTLS OFF[\s\S]*?set\(CURL_USE_RUSTLS OFF[\s\S]*?set\(CURL_WINDOWS_SSPI OFF[\s\S]*?set\(USE_OPENSSL_QUIC OFF[\s\S]*?set\(USE_NGHTTP2 ON[\s\S]*?set\(USE_NGTCP2 ON[\s\S]*?set\(USE_QUICHE OFF[\s\S]*?set\(USE_MSH3 OFF[\s\S]*?set\(CURL_DISABLE_LDAP ON[\s\S]*?set\(CURL_DISABLE_LDAPS ON[\s\S]*?set\(USE_WIN32_LDAP OFF[\s\S]*?set\(USE_LIBIDN2 OFF[\s\S]*?set\(USE_APPLE_IDN OFF[\s\S]*?set\(CURL_USE_LIBSSH2 OFF[\s\S]*?set\(CURL_USE_LIBSSH OFF[\s\S]*?set\(CURL_USE_WOLFSSH OFF[\s\S]*?set\(CURL_USE_GSASL OFF[\s\S]*?set\(CURL_USE_GSSAPI OFF/u,
    'libcurl 必须固定静态 AWS-LC + nghttp2 + ngtcp2/nghttp3 并显式禁用可选宿主依赖发现');
  assert.match(moduleCmake,
    /network_unified_server_provider\.cpp/u,
    'network_server Native source set 必须显式包含统一单事件循环服务端源');
  for (const target of ['uv_a', 'libcurl_static']) {
    assert.match(moduleCmake,
      new RegExp(`set_target_properties\\(${target} PROPERTIES PREFIX ""\\)`, 'u'),
      `${target} 的 Windows 静态归档不得保留 lib 前缀`);
  }
  assert.match(moduleCmake,
    /-Wl,--exclude-libs,ALL[\s\S]*?-Wl,-Bsymbolic[\s\S]*?-Wl,--version-script=/u,
    'Linux 共享库目标必须强制启用 --exclude-libs,ALL、-Bsymbolic 与只导出 ofsn_* 的 --version-script');
  assert.match(nativeModuleCmake,
    /function\(ofsl_attach_network_native_fixture target\)[\s\S]*?if\(WIN32\)[\s\S]*?target_link_libraries\(\$\{target\} PRIVATE ws2_32\)[\s\S]*?endif\(\)[\s\S]*?ofsl_attach_network_native_runtime\(\$\{target\}\)/u,
    'Network fixture 必须统一复用 Windows socket ABI 与共享 runtime 附着接线');
  for (const target of ['cpp_test', 'resource_test', 'typed_test']) {
    assert.match(nativeModuleCmake,
      new RegExp(`if\\(_module_is_network\\)[\\s\\S]*?ofsl_attach_network_native_fixture\\(\\$\\{_module_${target}_target\\}\\)`, 'u'),
      `${target} 必须通过统一 Network fixture 接线获得 ws2_32 与共享 runtime DLL`);
  }
});

test('Native module CMake 拆分保持函数唯一来源', () => {
  assert.match(moduleCmake,
    /function\(ofsl_collect_network_native_provider_targets[\s\S]*?endfunction\(\)[\s\S]*?include\("\$\{OFSL_ROOT\}\/cmake\/ofsl-native-module\.cmake"\)[\s\S]*?function\(ofsl_add_module/u,
    '主 CMake 必须在依赖 helper 后载入 Native module 函数组');
  for (const name of [
    'ofsl_collect_module_platform_libraries',
    'ofsl_attach_native_export_surface',
    'ofsl_add_wasm_module',
    'ofsl_add_native_module',
    'ofsl_add_native_foundation',
  ]) {
    const definitionPattern = new RegExp(`function\\(${name}\\b`, 'gu');
    const definitionCount = [primaryModuleCmake, nativeModuleCmake]
      .reduce((count, source) => count + [...source.matchAll(definitionPattern)].length, 0);
    assert.equal(definitionCount, 1, `${name} 必须在两个物理 CMake 文件中恰好定义一次`);
    assert.doesNotMatch(primaryModuleCmake, new RegExp(`function\\(${name}\\b`, 'u'),
      `${name} 不得在主 CMake 形成第二份定义`);
    assert.match(nativeModuleCmake, new RegExp(`function\\(${name}\\b`, 'u'),
      `${name} 必须仅由 Native module CMake 定义`);
  }
});
