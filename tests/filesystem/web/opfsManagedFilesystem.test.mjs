// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-browser-opfs-provider
// Playwright 真实 Chromium 双 origin 验收测试（严格覆盖 RFC-0049 附录全部 8 条 browserOpfsProofGate）：
// 1. 静态与运行时双证正式 ofsl_filesystem.wasm 链接并真实调用 Emscripten WasmFS OPFS 后端；
// 2. Broker origin（COOP/COEP）独立 Dedicated Worker + Guest 独立 origin 隔离，同源 Worker 显式拒绝；
// 3. 跨 Worker 重启与新 epoch 持久化恢复 + 不同 principalId 同 rootId 物理命名空间彻底隔离；
// 4. Guest 原生 OPFS 无法触达 Broker 数据 + 伪造 identity/origin、重放旧 epoch 与重放 RPC 均拒绝；
// 5. 撤销/关闭/stale handle 全部拒绝且零泄漏，正常关闭与撤销保留持久数据；
// 6. rmRecursive、mkdtemp、lstat 与既有读写操作共走同一 namespace 与 C++ Core，不支持 POSIX 返回 -5；
// 7. 缺失 OPFS / 非 Worker 主线程返回 -5 零 MEMFS 回退 + 路径逃逸与配额超限安全阻断且不毁损数据；
// 8. >= 1000 次并发/连续读写开关压测 0 UAF、零主线程阻塞、browser-volatile-fs-v1 零回归。

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { readRepositoryVersion } from '../../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveCryptoBrowserPlaywright } from '../../browser/cryptoWasmBrowserSupport.mjs';
import { runTestProcess } from '../../framework/run-test-process.mjs';
import { mkRepoTempDirIn } from '../../framework/temp-root.mjs';
import { startDualOriginOpfsServers } from './opfsBrowserFixtureScripts.mjs';

const repoRoot = resolve(import.meta.dirname, '../../..');

function locateOpfsBuildArtifacts(outputBaseRoot) {
  const buildWebRoot = resolve(outputBaseRoot, 'build/web');
  if (!existsSync(buildWebRoot)) return null;
  for (const entry of readdirSync(buildWebRoot)) {
    const genRoot = resolve(buildWebRoot, entry, 'gen');
    const wasmDir = resolve(genRoot, 'wasm/ofsl_filesystem');
    const catalogFile = resolve(genRoot, 'metadata/permission-catalog/filesystem.json');
    if (existsSync(resolve(wasmDir, 'ofsl_filesystem_opfs.js'))
        && existsSync(resolve(wasmDir, 'ofsl_filesystem_opfs.wasm'))
        && existsSync(catalogFile)) {
      const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'));
      return {
        wasmDir,
        opfsGlueFile: 'ofsl_filesystem_opfs.js',
        compatibilityId: catalog.compatibilityId,
        openfsnModulesRoot: null,
      };
    }
  }
  return null;
}

function locatePackedWebModulesArtifacts() {
  const version = readRepositoryVersion({ sourceRoot: repoRoot });
  const modulesRoot = resolve(repoRoot, 'dist/web', `dev-${version}`, 'openfsn_modules/openfsn');
  const fsRoot = resolve(modulesRoot, 'ofsl-filesystem');
  const runtimeRoot = resolve(modulesRoot, 'ofsl-runtime');
  const wasmDir = resolve(fsRoot, 'wasm');
  const catalogFile = resolve(fsRoot, 'metadata/permission-catalog/filesystem.json');
  if (existsSync(resolve(wasmDir, 'ofsl_filesystem_opfs.wasm.js'))
      && existsSync(resolve(wasmDir, 'ofsl_filesystem_opfs.wasm'))
      && existsSync(resolve(wasmDir, 'ofsl_filesystem.wasm.js'))
      && existsSync(resolve(wasmDir, 'ofsl_filesystem.wasm'))
      && existsSync(resolve(runtimeRoot, 'js/index.js'))
      && existsSync(catalogFile)) {
    const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'));
    return {
      wasmDir,
      opfsGlueFile: 'ofsl_filesystem_opfs.wasm.js',
      compatibilityId: catalog.compatibilityId,
      openfsnModulesRoot: modulesRoot,
    };
  }
  return null;
}

function resolveOrBuildOpfsArtifacts() {
  if (process.env.OFSL_OPFS_WASM_DIR && process.env.OFSL_OPFS_COMPATIBILITY_ID) {
    const wasmDir = resolve(process.env.OFSL_OPFS_WASM_DIR);
    const opfsGlueFile = existsSync(resolve(wasmDir, 'ofsl_filesystem_opfs.wasm.js'))
      ? 'ofsl_filesystem_opfs.wasm.js'
      : 'ofsl_filesystem_opfs.js';
    assert.ok(existsSync(resolve(wasmDir, opfsGlueFile)), `缺少 OPFS JS：${wasmDir}/${opfsGlueFile}`);
    assert.ok(existsSync(resolve(wasmDir, 'ofsl_filesystem_opfs.wasm')), `缺少 OPFS WASM：${wasmDir}`);
    return {
      wasmDir,
      opfsGlueFile,
      compatibilityId: process.env.OFSL_OPFS_COMPATIBILITY_ID,
      openfsnModulesRoot: null,
      cleanup: () => {},
    };
  }
  if (process.env.OFSL_OPFS_OUTPUT_ROOT) {
    const located = locateOpfsBuildArtifacts(resolve(process.env.OFSL_OPFS_OUTPUT_ROOT));
    assert.ok(located, `未在 OFSL_OPFS_OUTPUT_ROOT 找到正式 OPFS 产物：${process.env.OFSL_OPFS_OUTPUT_ROOT}`);
    return { ...located, cleanup: () => {} };
  }
  const packed = locatePackedWebModulesArtifacts();
  if (packed) {
    return { ...packed, cleanup: () => {} };
  }
  const tempRoot = mkRepoTempDirIn(repoRoot, resolve(repoRoot, 'temp/tests/filesystem'), 'opfs-browser-proof');
  mkdirSync(tempRoot, { recursive: true });
  writeFileSync(resolve(tempRoot, 'README.md'), 'Playwright 双 origin OPFS 证明门独立构建目录；测试结束后自动清理。\n', 'utf8');
  const gen = runTestProcess(process.execPath, [
    'scripts/generator/generate-from-idl.mjs',
    '--modules', 'filesystem_io,filesystem_meta,filesystem_watch,filesystem_lock,filesystem_glob',
    '--output-target', 'web',
    '--out-dir', tempRoot,
  ], { cwd: repoRoot, encoding: 'utf8', timeout: 120_000 });
  assert.equal(gen.status, 0, `生成 IDL 胶水失败：${gen.stdout}\n${gen.stderr}`);
  const build = runTestProcess(process.execPath, [
    'scripts/wasm/build-module-wasm.mjs',
    '--module', 'filesystem_io',
    '--filesystem-opfs',
    '--output-target', 'web',
    '--output-root', tempRoot,
  ], { cwd: repoRoot, encoding: 'utf8', timeout: 180_000 });
  assert.equal(build.status, 0, `构建 OPFS WASM 失败：${build.stdout}\n${build.stderr}`);
  const located = locateOpfsBuildArtifacts(tempRoot);
  assert.ok(located, `未在构建输出根找到 OPFS 产物：${tempRoot}`);
  return {
    ...located,
    cleanup: () => {
      try { rmSync(tempRoot, { recursive: true, force: true }); } catch { /* 忽略清理异常 */ }
    },
  };
}

test('RFC-0049 browserOpfsProofGate 8 项双 origin 真实 Chromium 验收全链路', {
  timeout: 300_000,
}, async () => {
  const artifacts = resolveOrBuildOpfsArtifacts();
  const runtimeDistDir = resolve(repoRoot, 'packages/ofsl-runtime/dist');
  assert.ok(existsSync(resolve(runtimeDistDir, 'browserOpfsWorkerHost.js')),
    '缺少已编译的 @openfsn/ofsl-runtime dist 产物，请先运行 build-packages');

  // === Gate 1 (静态部分)：证明正式 OPFS 变体真实链接了 Emscripten WasmFS OPFS backend ===
  const glueSource = readFileSync(resolve(artifacts.wasmDir, artifacts.opfsGlueFile), 'utf8');
  assert.match(glueSource, /var __wasmfs_opfs_init_root_directory/u, 'Gate 1: 必须真实链接 WasmFS OPFS 后端');
  assert.match(glueSource, /createSyncAccessHandle/u, 'Gate 1: 必须真实链接 SyncAccessHandle');
  if (artifacts.openfsnModulesRoot) {
    const defaultGlue = readFileSync(resolve(artifacts.wasmDir, 'ofsl_filesystem.wasm.js'), 'utf8');
    assert.doesNotMatch(defaultGlue, /\bPThread\b/u, '双产物红线：同包默认 ofsl_filesystem.wasm.js 严禁启用 PThread');
  }

  const servers = await startDualOriginOpfsServers({
    wasmDir: artifacts.wasmDir,
    runtimeDistDir,
    openfsnModulesRoot: artifacts.openfsnModulesRoot,
  });
  const profileDir = mkRepoTempDirIn(repoRoot, resolve(repoRoot, 'temp/tests/filesystem'), 'opfs-chromium-profile');
  writeFileSync(resolve(profileDir, 'README.md'), 'Playwright OPFS 验收独立 Chromium Profile；测试结束自动清理。\n', 'utf8');

  let context = null;
  try {
    const { chromium, binding } = resolveCryptoBrowserPlaywright({
      sourceRoot: repoRoot,
      onUnavailable(message) { throw new Error(message); },
    });
    context = await chromium.launchPersistentContext(resolve(profileDir, 'user-data'), {
      executablePath: binding.executablePath,
      headless: true,
      args: ['--disable-crash-reporter', '--disable-crashpad'],
    });
    const brokerPage = context.pages()[0] ?? await context.newPage();
    const guestPage = await context.newPage();

    const pageErrors = [];
    brokerPage.on('pageerror', (err) => pageErrors.push(`broker: ${err.message}`));
    guestPage.on('pageerror', (err) => pageErrors.push(`guest: ${err.message}`));

    await brokerPage.goto(`${servers.brokerOrigin}/broker.html`, { waitUntil: 'domcontentloaded' });
    await guestPage.goto(`${servers.guestOrigin}/guest.html`, { waitUntil: 'domcontentloaded' });

    const principalAlpha = {
      issuer: 'https://broker-idp.openfsn.test',
      audience: 'openfsn-ofsl-opfs',
      applicationId: 'miniapp-wallet',
      subjectId: 'principal-alpha',
      tenantId: 'tenant-1',
    };
    const principalBeta = {
      issuer: 'https://broker-idp.openfsn.test',
      audience: 'openfsn-ofsl-opfs',
      applicationId: 'miniapp-wallet',
      subjectId: 'principal-beta',
      tenantId: 'tenant-1',
    };

    // === Gate 2：验证双 origin 独立 + COOP/COEP 隔离 + 同源 Worker 显式拒绝 ===
    const brokerInfo = await brokerPage.evaluate(() => window.opfsBrokerApi.originInfo());
    const guestOriginActual = await guestPage.evaluate(() => window.guestOpfsApi.origin());
    assert.equal(brokerInfo.origin, servers.brokerOrigin, 'Gate 2: Broker origin 必须准确匹配');
    assert.equal(guestOriginActual, servers.guestOrigin, 'Gate 2: Guest origin 必须准确匹配');
    assert.notEqual(brokerInfo.origin, guestOriginActual, 'Gate 2: Broker 与 Guest 必须为不同 origin');
    assert.equal(brokerInfo.crossOriginIsolated, true, 'Gate 2: Broker origin 必须处于 crossOriginIsolated');

    const sameOriginProbe = await brokerPage.evaluate(
      (principal) => window.opfsBrokerApi.runWorkerNegativeProbe('sameOriginRejected', { principal }),
      principalAlpha,
    );
    assert.equal(sameOriginProbe.ok, true);
    assert.equal(sameOriginProbe.result.tsRejected, true, 'Gate 2: TS 宿主层必须拒绝同源 Worker 冒充隔离');
    assert.equal(sameOriginProbe.result.cppStatus, -5, 'Gate 2: C++ 策略层必须拒绝同源 Worker（返回 -5）');
    assert.equal(sameOriginProbe.result.missingGuestTsRejected, true, 'B-4: TS 宿主层必须拒绝省略 guestOrigin');
    assert.equal(sameOriginProbe.result.missingGuestCppStatus, -5, 'B-4: C++ 策略层必须拒绝省略 guestOrigin（返回 -5）');

    // === Gate 7 (环境部分)：Window 主线程与缺失 OPFS API 必须 fail-closed 返回 -5 且无 MEMFS 回退 ===
    const mainThreadStatus = await brokerPage.evaluate(
      (principal) => window.opfsBrokerApi.testMainThreadFailClosed(principal),
      principalAlpha,
    );
    assert.equal(mainThreadStatus, -5, 'Gate 7: Window 主线程创建 browser-opfs-fs-v1 必须返回 -5');

    const missingOpfsProbe = await brokerPage.evaluate(
      ({ principal, guestOrigin }) => window.opfsBrokerApi.runWorkerNegativeProbe('missingOpfsApi', { principal, guestOrigin }),
      { principal: principalAlpha, guestOrigin: servers.guestOrigin },
    );
    assert.equal(missingOpfsProbe.ok, true);
    assert.equal(missingOpfsProbe.result.status, -5, 'Gate 7: 缺失 OPFS API 必须返回 -5 零回退');

    // === Gate 1 (运行时部分) + Gate 3 (写入 & 跨 Worker 重启持久化恢复) ===
    const sessA1 = await brokerPage.evaluate(
      (opts) => window.opfsBrokerApi.startWorkerSession(opts),
      {
        guestOrigin: servers.guestOrigin,
        epochId: 'epoch-alpha-0001',
        principal: principalAlpha,
        compatibilityId: artifacts.compatibilityId,
        sessionId: 'alpha-sess-1',
      },
    );
    assert.equal(sessA1.ok, true, `Gate 1/3: 启动 Alpha Worker 1 失败：${JSON.stringify(sessA1)}`);
    assert.equal(sessA1.init.binaryUnit, 'ofsl_filesystem_opfs', 'Broker Worker 必须绑定独立 ofsl_filesystem_opfs 二进制单元');
    if (artifacts.openfsnModulesRoot) {
      assert.equal(
        sessA1.init.resolvedOpfsModuleHref,
        `${servers.brokerOrigin}/openfsn_modules/openfsn/ofsl-filesystem/wasm/ofsl_filesystem_opfs.wasm.js`,
        'Broker Worker 零配置必须自动解析同槽打包的 ofsl_filesystem_opfs.wasm.js',
      );
      // 同步在未配置 COOP/COEP 的 Guest 普通页面验证默认非 pthread ofsl_filesystem.wasm 零回归。
      const guestDefault = await guestPage.evaluate(
        (cid) => window.guestOpfsApi.testDefaultNonPthreadWasmOnUnisolatedPage({ compatibilityId: cid }),
        artifacts.compatibilityId,
      );
      assert.equal(guestDefault.skipped, false);
      assert.equal(guestDefault.crossOriginIsolated, false, 'Guest 页面必须处于未配置 COOP/COEP 的普通非隔离上下文');
      assert.equal(guestDefault.bindStatus, 0);
      assert.equal(guestDefault.writeStatus, 0);
      assert.equal(guestDefault.readStatus, 0);
      assert.equal(guestDefault.readText, 'non-pthread-ok', '普通非隔离网页加载默认非 pthread ofsl_filesystem.wasm 必须零回归');
      assert.equal(guestDefault.opfsStatus, -5, '普通非隔离网页调用默认产物的 browser-opfs-fs-v1 必须稳定返回 -5');
    }

    const alphaPayload = 'alpha-persistent-secret-v224';
    const writeA1 = await brokerPage.evaluate(
      ({ key, text }) => window.opfsBrokerApi.callSession(key, 'writeText', { uri: 'datafile://root/secret.bin', text }),
      { key: sessA1.sessionKey, text: alphaPayload },
    );
    assert.equal(writeA1.ok, true);
    assert.equal(writeA1.result.status, 0, 'Gate 1/3: Alpha 写入 OPFS 必须成功');
    assert.equal(writeA1.result.written, alphaPayload.length);

    // 验证物理浏览器 OPFS 确实落地了 ns-<sha256>/secret.bin（证明真实调用 WasmFS OPFS 后端，非 MEMFS！）
    const physOpfs = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'inspectPhysicalOpfs', {}),
      sessA1.sessionKey,
    );
    assert.equal(physOpfs.ok, true);
    const nsFiles = physOpfs.result.entries.filter((e) => /^ns-[0-9a-f]{64}\/secret\.bin$/u.test(e.path));
    assert.equal(nsFiles.length, 1, `Gate 1: 物理 OPFS 根目录必须存在 SHA-256 隔离目录与 secret.bin，实际：${JSON.stringify(physOpfs.result.entries)}`);
    assert.equal(nsFiles[0].size, alphaPayload.length);

    // 彻底销毁 Worker A1，再起全新 Worker A2 + 全新 epoch 验证跨重启持久读回
    await brokerPage.evaluate((key) => window.opfsBrokerApi.closeWorkerSession(key), sessA1.sessionKey);

    const sessA2 = await brokerPage.evaluate(
      (opts) => window.opfsBrokerApi.startWorkerSession(opts),
      {
        guestOrigin: servers.guestOrigin,
        epochId: 'epoch-alpha-0002',
        principal: principalAlpha,
        compatibilityId: artifacts.compatibilityId,
        sessionId: 'alpha-sess-2',
        limits: { auditSlotsPerAuthority: '4096' },
      },
    );
    assert.equal(sessA2.ok, true, `Gate 3: 重启 Alpha Worker 2 失败：${JSON.stringify(sessA2)}`);

    const readA2 = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'readText', { uri: 'datafile://root/secret.bin' }),
      sessA2.sessionKey,
    );
    assert.equal(readA2.ok, true);
    assert.equal(readA2.result.status, 0);
    assert.equal(readA2.result.text, alphaPayload, 'Gate 3: 销毁 Worker 后新建 epoch 必须精确读回持久数据');

    // === Gate 3 (跨 identity 隔离)：Principal Beta 同 rootId("root") 看不到 Alpha 数据且互不覆盖 ===
    const sessB1 = await brokerPage.evaluate(
      (opts) => window.opfsBrokerApi.startWorkerSession(opts),
      {
        guestOrigin: servers.guestOrigin,
        epochId: 'epoch-beta-0001',
        principal: principalBeta,
        compatibilityId: artifacts.compatibilityId,
        sessionId: 'beta-sess-1',
      },
    );
    assert.equal(sessB1.ok, true);

    const betaSeesAlpha = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'exists', { uri: 'datafile://root/secret.bin' }),
      sessB1.sessionKey,
    );
    assert.equal(betaSeesAlpha.ok, true);
    assert.equal(betaSeesAlpha.result.status, 0);
    assert.equal(betaSeesAlpha.result.exists, false, 'Gate 3: 不同 principal 同 rootId 绝对不可见彼此数据');

    const betaPayload = 'beta-isolated-data-v224';
    const writeB1 = await brokerPage.evaluate(
      ({ key, text }) => window.opfsBrokerApi.callSession(key, 'writeText', { uri: 'datafile://root/secret.bin', text }),
      { key: sessB1.sessionKey, text: betaPayload },
    );
    assert.equal(writeB1.ok, true);
    assert.equal(writeB1.result.status, 0);

    // 复验 Alpha 的 secret.bin 未被 Beta 覆盖
    const recheckA = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'readText', { uri: 'datafile://root/secret.bin' }),
      sessA2.sessionKey,
    );
    assert.equal(recheckA.result.text, alphaPayload, 'Gate 3: Beta 写入同 URI 不得污染 Alpha 数据');
    await brokerPage.evaluate((key) => window.opfsBrokerApi.closeWorkerSession(key), sessB1.sessionKey);

    // === Gate 4：Guest 原生 OPFS 无法触达 Broker 数据 + 伪造身份/origin/重放旧 epoch/重放 RPC 拒绝 ===
    const guestOpfs = await guestPage.evaluate(() => window.guestOpfsApi.inspectAndWriteOwnOpfs());
    assert.equal(guestOpfs.origin, servers.guestOrigin);
    assert.equal(
      guestOpfs.before.some((e) => e.path.startsWith('ns-') || e.path.includes('secret.bin')),
      false,
      `Gate 4: Guest 原生 OPFS 绝不能看到 Broker 任何目录或文件：${JSON.stringify(guestOpfs.before)}`,
    );
    const brokerCheckGuest = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'inspectPhysicalOpfs', {}),
      sessA2.sessionKey,
    );
    assert.equal(
      brokerCheckGuest.result.entries.some((e) => e.path.includes('guest-own-probe.txt')),
      false,
      'Gate 4: Guest 写入的文件也不得出现在 Broker OPFS 分区',
    );

    const secNeg = await brokerPage.evaluate(
      ({ key, principal, guestOrigin }) => window.opfsBrokerApi.callSession(key, 'testSecurityNegatives', { principal, guestOrigin }),
      { key: sessA2.sessionKey, principal: principalAlpha, guestOrigin: servers.guestOrigin },
    );
    assert.equal(secNeg.ok, true);
    assert.equal(secNeg.result.forgedOwnerCode, -9, 'Gate 4: 伪造不同 subjectId 创建 owner 必须返回 -9');
    assert.equal(secNeg.result.replayStatus, -9, 'Gate 4: 重放已用 authorityInstanceId 必须返回 -9');
    assert.equal(secNeg.result.forgedOriginStatus, -5, 'Gate 4: 伪造 brokerOrigin 必须返回 -5');
    assert.equal(secNeg.result.mariadbStatus, -5, 'Gate 6/红线: MariaDB 搭配 browser-opfs-fs-v1 必须返回 -5');
    assert.equal(secNeg.result.escapeDotDot, -2, 'Gate 7: 路径穿越 .. 必须返回 -2');
    assert.equal(secNeg.result.escapeCtrl, -2, 'Gate 7: 控制字符路径必须返回 -2');
    assert.equal(secNeg.result.escapeAbs, -2, 'Gate 7: 双斜杠非法路径必须返回 -2');

    // B-4 回归：省略 callerOrigin 的 RPC 必须被拒绝返回 -9
    const missingCallerRpc = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.sendRawRpc(key, {
        id: 'raw-missing-caller-1',
        epochId: 'epoch-alpha-0002',
        action: 'exists',
        payload: { uri: 'datafile://root/secret.bin' },
      }),
      sessA2.sessionKey,
    );
    assert.equal(missingCallerRpc.ok, false);
    assert.equal(missingCallerRpc.status, -9, 'B-4: 省略 callerOrigin 的 RPC 必须返回 -9');

    // 验证 RPC 层旧 epoch 与重复 requestId 重放拒绝
    const badEpochRpc = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.sendRawRpc(key, {
        id: 'raw-bad-epoch-1',
        epochId: 'epoch-alpha-0001',
        callerOrigin: window.location.origin,
        action: 'exists',
        payload: { uri: 'datafile://root/secret.bin' },
      }),
      sessA2.sessionKey,
    );
    assert.equal(badEpochRpc.ok, false);
    assert.equal(badEpochRpc.status, -9, 'Gate 4: 旧 epochId RPC 必须被拒绝返回 -9');

    const replayRpc1 = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.sendRawRpc(key, {
        id: 'raw-replay-fixed-id',
        epochId: 'epoch-alpha-0002',
        callerOrigin: window.location.origin,
        action: 'exists',
        payload: { uri: 'datafile://root/secret.bin' },
      }),
      sessA2.sessionKey,
    );
    assert.equal(replayRpc1.ok, true);
    const replayRpc2 = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.sendRawRpc(key, {
        id: 'raw-replay-fixed-id',
        epochId: 'epoch-alpha-0002',
        callerOrigin: window.location.origin,
        action: 'exists',
        payload: { uri: 'datafile://root/secret.bin' },
      }),
      sessA2.sessionKey,
    );
    assert.equal(replayRpc2.ok, false);
    assert.equal(replayRpc2.status, -9, 'Gate 4: 重放相同 RPC request.id 必须被拒绝返回 -9');

    // === Gate 6：同一 namespace + C++ Core 的 mkdtemp、lstat、rmRecursive 及不支持 POSIX 返回 -5 ===
    const mkd = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'mkdtemp', { uri: 'datafile://root/work-XXXXXX' }),
      sessA2.sessionKey,
    );
    assert.equal(mkd.ok, true);
    assert.equal(mkd.result.status, 0, 'Gate 6: mkdtemp 在 OPFS 必须成功');
    assert.match(mkd.result.uri, /^datafile:\/\/root\/work-[A-Za-z0-9]{6}$/u);

    const nestedFileUri = `${mkd.result.uri}/sub/item.txt`;
    const mkSub = await brokerPage.evaluate(
      ({ key, uri }) => window.opfsBrokerApi.callSession(key, 'mkdir', { uri, recursive: true }),
      { key: sessA2.sessionKey, uri: `${mkd.result.uri}/sub` },
    );
    assert.equal(mkSub.result.status, 0, 'Gate 6: mkdir 在 OPFS 必须成功');
    const wrNested = await brokerPage.evaluate(
      ({ key, uri }) => window.opfsBrokerApi.callSession(key, 'writeText', { uri, text: 'nested-opfs' }),
      { key: sessA2.sessionKey, uri: nestedFileUri },
    );
    assert.equal(wrNested.result.status, 0);

    const stFile = await brokerPage.evaluate(
      ({ key, uri }) => window.opfsBrokerApi.callSession(key, 'lstat', { uri }),
      { key: sessA2.sessionKey, uri: nestedFileUri },
    );
    assert.equal(stFile.result.status, 0, 'Gate 6: lstat 文件必须成功');
    assert.equal(stFile.result.stat.kind, 'file');
    assert.equal(String(stFile.result.stat.size), String('nested-opfs'.length));

    const stDir = await brokerPage.evaluate(
      ({ key, uri }) => window.opfsBrokerApi.callSession(key, 'lstat', { uri }),
      { key: sessA2.sessionKey, uri: mkd.result.uri },
    );
    assert.equal(stDir.result.status, 0, 'Gate 6: lstat 目录必须成功');
    assert.equal(stDir.result.stat.kind, 'directory');

    const rmRes = await brokerPage.evaluate(
      ({ key, uri }) => window.opfsBrokerApi.callSession(key, 'rmRecursive', { uri }),
      { key: sessA2.sessionKey, uri: mkd.result.uri },
    );
    assert.equal(rmRes.result.status, 0, 'Gate 6: rmRecursive 递归删除非空 OPFS 子树必须成功');

    const afterRm = await brokerPage.evaluate(
      ({ key, uri }) => window.opfsBrokerApi.callSession(key, 'exists', { uri }),
      { key: sessA2.sessionKey, uri: mkd.result.uri },
    );
    assert.equal(afterRm.result.exists, false, 'Gate 6: rmRecursive 后目录必须不存在');

    const unsupported = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'testUnsupportedPosix', { existingUri: 'datafile://root/secret.bin' }),
      sessA2.sessionKey,
    );
    assert.equal(unsupported.result.symlinkStatus, -5, 'Gate 6: symlink 必须返回 -5 不伪造');
    assert.equal(unsupported.result.chmodStatus, -5, 'Gate 6: chmod 必须返回 -5 不伪造');
    assert.equal(unsupported.result.hardLinkStatus, -5, 'Gate 6: hardLink 必须返回 -5 不伪造');

    // === Gate 7 (配额保护)：单次超限与 Chromium CDP 真实存储配额超限不伪成功且保留已有文件 ===
    const quotaSetup = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'testQuotaPreservesExisting', { phase: 'setup' }),
      sessA2.sessionKey,
    );
    assert.equal(quotaSetup.ok, true);
    assert.equal(quotaSetup.result.setupStatus, 0);
    assert.equal(quotaSetup.result.overLimitStatus, -2, 'Gate 7: 单次写超 64 MiB 必须返回 -2');

    const cdp = await context.newCDPSession(brokerPage);
    let quotaOverflow;
    try {
      await cdp.send('Storage.overrideQuotaForOrigin', {
        origin: servers.brokerOrigin,
        quotaSize: 1024,
      });
      quotaOverflow = await brokerPage.evaluate(
        (key) => window.opfsBrokerApi.callSession(key, 'testQuotaPreservesExisting', {
          phase: 'overflowWrite',
          bytes: 524288,
        }),
        sessA2.sessionKey,
      );
    } finally {
      await cdp.send('Storage.overrideQuotaForOrigin', {
        origin: servers.brokerOrigin,
        quotaSize: 512 * 1024 * 1024,
      });
    }
    assert.equal(quotaOverflow.ok, true);
    assert.notEqual(quotaOverflow.result.quotaWriteStatus, 0, 'Gate 7: 真实存储配额耗尽必须返回错误码不得伪成功');

    const quotaAfter = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'testQuotaPreservesExisting', { phase: 'verify' }),
      sessA2.sessionKey,
    );
    assert.equal(quotaAfter.ok, true);
    assert.equal(quotaAfter.result.afterKeep.status, 0);
    assert.equal(quotaAfter.result.afterKeep.text, 'must-survive-quota', 'Gate 7: 配额失败绝不得损坏既有持久文件');

    // === Gate 8 (压测 >= 1000 次操作 0 UAF + 零主线程阻塞 + volatile 零回归) ===
    const stress = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'stress1000', { iterations: 220 }),
      sessA2.sessionKey,
    );
    assert.equal(stress.ok, true);
    assert.equal(stress.result.ok, true, `Gate 8: 压测失败：${JSON.stringify(stress.result)}`);
    assert.ok(stress.result.totalOps >= 1000, `Gate 8: 压测操作数须 >= 1000，实际 ${stress.result.totalOps}`);
    assert.ok(stress.rafTicks >= 1, `Gate 8: Window 主线程在压测期间须保持异步非阻塞，rafTicks=${stress.rafTicks}`);

    // === B-3 回归：同 Worker 并发两个独立 epoch（且有失效 database bridge 共存），各自 revoke 精准实时生效互不误伤 ===
    const dualRevoke = await brokerPage.evaluate(
      ({ key, compatibilityId, principal, guestOrigin }) => window.opfsBrokerApi.callSession(
        key,
        'testConcurrentDualEpochRevoke',
        {
          compatibilityId,
          principal,
          guestOrigin,
          epoch1: 'epoch-dual-0001',
          epoch2: 'epoch-dual-0002',
        },
      ),
      {
        key: sessA2.sessionKey,
        compatibilityId: artifacts.compatibilityId,
        principal: principalAlpha,
        guestOrigin: servers.guestOrigin,
      },
    );
    assert.equal(dualRevoke.ok, true, `B-3: 双 epoch 并发撤销测试调用失败：${JSON.stringify(dualRevoke)}`);
    assert.equal(dualRevoke.result.w1Before, 0, 'B-3: epoch1 撤销前写入应成功');
    assert.equal(dualRevoke.result.w2Before, 0, 'B-3: epoch2 撤销前写入应成功');
    assert.equal(dualRevoke.result.w1AfterRevoke1, -9, 'B-3: host1.revoke() 后 epoch1 句柄必须立即返回 -9');
    assert.equal(dualRevoke.result.w2AfterRevoke1, 0, 'B-3: host1.revoke() 绝不得误伤并发活跃的 epoch2');
    assert.equal(dualRevoke.result.w2AfterRevoke2, -9, 'B-3: 第二 epoch host2.revoke() 必须 100% 立即吊销 C++ 句柄返回 -9');

    const volatileCheck = await brokerPage.evaluate(
      ({ key, compatibilityId, principal }) => window.opfsBrokerApi.callSession(
        key, 'testVolatileStillWorks', { compatibilityId, principal },
      ),
      { key: sessA2.sessionKey, compatibilityId: artifacts.compatibilityId, principal: principalAlpha },
    );
    assert.equal(volatileCheck.ok, true, `Gate 8: browser-volatile-fs-v1 调用失败：${JSON.stringify(volatileCheck)}`);
    assert.equal(volatileCheck.result.writeRes.status, 0, 'Gate 8: browser-volatile-fs-v1 写必须零回归');
    assert.equal(volatileCheck.result.readRes.text, 'memfs-volatile', 'Gate 8: browser-volatile-fs-v1 读必须零回归');

    // === Gate 5：撤销/关闭/stale handle 全部拒绝 -9，且重启后保留持久数据 ===
    const revokeRes = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'revokeAndCheckStale', {}),
      sessA2.sessionKey,
    );
    assert.equal(revokeRes.ok, true);
    assert.equal(revokeRes.result.staleWrite, -9, 'Gate 5: 撤销后旧 context 写入必须返回 -9');
    assert.equal(revokeRes.result.staleHandleWrite, -9, 'Gate 5: 撤销后 stale handle 写入必须返回 -9');
    assert.equal(revokeRes.result.rebindCode, -9, 'Gate 5: 撤销后旧 grant 重绑必须返回 -9');
    assert.equal(revokeRes.result.stateAfter, 'closing', 'Gate 5: 撤销后 authority 必须进入 closing');
    await brokerPage.evaluate((key) => window.opfsBrokerApi.terminateWorkerAbruptly(key), sessA2.sessionKey);

    // 重启 Worker A3 核实撤销关闭后持久数据完整留存
    const sessA3 = await brokerPage.evaluate(
      (opts) => window.opfsBrokerApi.startWorkerSession(opts),
      {
        guestOrigin: servers.guestOrigin,
        epochId: 'epoch-alpha-0003',
        principal: principalAlpha,
        compatibilityId: artifacts.compatibilityId,
        sessionId: 'alpha-sess-3',
      },
    );
    assert.equal(sessA3.ok, true);
    const readAfterRevoke = await brokerPage.evaluate(
      (key) => window.opfsBrokerApi.callSession(key, 'readText', { uri: 'datafile://root/secret.bin' }),
      sessA3.sessionKey,
    );
    assert.equal(readAfterRevoke.result.status, 0);
    assert.equal(readAfterRevoke.result.text, alphaPayload, 'Gate 5: 撤销与关闭不得删除 OPFS 持久内容');
    await brokerPage.evaluate((key) => window.opfsBrokerApi.closeWorkerSession(key), sessA3.sessionKey);

    assert.deepEqual(pageErrors, [], `浏览器不得存在未捕获页面异常：${pageErrors.join('; ')}`);
  } finally {
    if (context) {
      try { await context.close(); } catch { /* 忽略清理异常 */ }
    }
    await servers.close();
    try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* 忽略清理异常 */ }
    artifacts.cleanup();
  }
});
