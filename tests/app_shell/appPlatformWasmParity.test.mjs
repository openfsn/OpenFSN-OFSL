// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave2-six-platform-acceptance
// 应用壳、生物识别与硬件密钥库、外设、电池及平台环境摘要真实 WASM + TS SDK 端到端 P5 验收测试。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadOfslWasm, OFSLError } from '@openfsn/ofsl-runtime';

import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const repositoryVersion = readRepositoryVersion({ sourceRoot: repoRoot });
const webModulesRoot = resolve(repoRoot, `dist/web/dev-${repositoryVersion}/openfsn_modules/openfsn`);
const utf8Encoder = new TextEncoder();

const OFSN_ERR_NOT_SUPPORTED = -5;
const OFSN_ERR_PERMISSION_DENIED = -9;
const OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE = -45001;
const OFSN_APP_SHELL_ERR_FOCUS_REQUIRED = -45007;
const OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL = -65002;
const OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE = -68001;
const OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE = -68002;
const OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND = -69002;

const FORBIDDEN_DEEPLINK_SCHEMES = Object.freeze([
  'javascript', 'vbscript', 'data', 'file', 'blob',
  'about', 'ms-msdt', 'ms-officecmd', 'search-ms', 'shell',
  'cmd', 'powershell', 'ms-cxh', 'jscript', 'livescript',
  'mocha', 'jar', 'view-source', 'filesystem',
]);

async function importWebSdkModule(relativePath) {
  const fullPath = resolve(webModulesRoot, relativePath);
  assert.ok(existsSync(fullPath), `缺少已物化 Web SDK 模块（请先构建 5 个 web profiles）：${fullPath}`);
  return import(pathToFileURL(fullPath).href);
}

async function loadPackageWasm(unitName, binaryUnit, pkgDirName) {
  const gluePath = resolve(webModulesRoot, `${pkgDirName}/wasm/${binaryUnit}.wasm.js`);
  assert.ok(existsSync(gluePath), `缺少已物化 WASM 胶水文件：${gluePath}`);
  return loadOfslWasm(unitName, {
    binaryUnit,
    defaultModuleUrl: pathToFileURL(gluePath),
  });
}

async function expectOfslError(promise, expectedCode, label) {
  await assert.rejects(
    promise,
    (error) => {
      assert.ok(error instanceof OFSLError, `${label} 必须抛出 OFSLError，实际：${String(error)}`);
      assert.equal(
        error.code,
        expectedCode,
        `${label} 错误码不匹配（预期 ${expectedCode}，实际 ${error.code}：${error.message}）`,
      );
      return true;
    },
    `${label} 未按预期拒绝`,
  );
}

async function destroyContexts(contexts) {
  for (const ctx of contexts) {
    if (ctx && typeof ctx.destroy === 'function') {
      await ctx.destroy();
    }
  }
}

test('用例 1：app_shell 组合 WASM 覆盖生命周期、代理剥离凭据、只读权限、19 项深链黑名单与富剪贴板', {
  timeout: 60_000,
}, async () => {
  const { AppLifecycle } = await importWebSdkModule('ofsl-app-shell/js/units/app_lifecycle/owners/AppLifecycle.js');
  const { AppConnectivity } = await importWebSdkModule('ofsl-app-shell/js/units/app_connectivity/owners/AppConnectivity.js');
  const { AppPermissions } = await importWebSdkModule('ofsl-app-shell/js/units/app_permissions/owners/AppPermissions.js');
  const { AppDeeplink } = await importWebSdkModule('ofsl-app-shell/js/units/app_deeplink/owners/AppDeeplink.js');
  const { Clipboard } = await importWebSdkModule('ofsl-app-shell/js/owners/Clipboard.js');

  // 同一组合 WASM（ofsl_app_shell）的各单元分别由对应 unit facade 创建线性内存 context。
  const lifecycleWasm = await loadPackageWasm('app_lifecycle', 'ofsl_app_shell', 'ofsl-app-shell');
  const connWasm = await loadPackageWasm('app_connectivity', 'ofsl_app_shell', 'ofsl-app-shell');
  const permWasm = await loadPackageWasm('app_permissions', 'ofsl_app_shell', 'ofsl-app-shell');
  const deeplinkWasm = await loadPackageWasm('app_deeplink', 'ofsl_app_shell', 'ofsl-app-shell');
  const shellWasm = await loadPackageWasm('app_shell', 'ofsl_app_shell', 'ofsl-app-shell');

  const createdContexts = [];
  const createCtx = async (wasm, perms) => {
    const ctx = await wasm.createContext(perms);
    createdContexts.push(ctx);
    return ctx;
  };

  try {
    // 1.1 app_lifecycle 持权查询、缺权拒止与真实浏览器 visibility/hasFocus 探测。
    const lcEmptyCtx = await createCtx(lifecycleWasm, []);
    const lifecycleCtx = await createCtx(lifecycleWasm, ['app.lifecycle.read']);
    await expectOfslError(AppLifecycle.getState(lcEmptyCtx), OFSN_ERR_PERMISSION_DENIED, 'app_lifecycle.getState 缺权');
    const state = await AppLifecycle.getState(lifecycleCtx);
    assert.equal(state.phase, 1, 'WASM 无 document 宿主下生命周期 phase 必须为 ACTIVE(1)');
    assert.equal(state.foreground, true, 'WASM 无 document 宿主下默认视为 ACTIVE 前台');
    assert.ok(state.transitionEpoch >= 1n);
    assert.ok(state.uptimeMs >= 0n);

    const prevDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    try {
      Object.defineProperty(globalThis, 'document', {
        value: { visibilityState: 'hidden', hasFocus: () => false },
        configurable: true,
        writable: true,
      });
      const hiddenState = await AppLifecycle.getState(lifecycleCtx);
      assert.equal(hiddenState.phase, 3, 'document.visibilityState=hidden 时必须返回 BACKGROUND(3)');
      assert.equal(hiddenState.foreground, false, 'document.visibilityState=hidden 时 foreground 必须为 false');
      assert.ok(hiddenState.transitionEpoch > state.transitionEpoch, '生命周期状态切换必须递增 transitionEpoch');

      Object.defineProperty(globalThis, 'document', {
        value: { visibilityState: 'visible', hasFocus: () => false },
        configurable: true,
        writable: true,
      });
      const inactiveState = await AppLifecycle.getState(lifecycleCtx);
      assert.equal(inactiveState.phase, 2, 'visible 但失焦时必须返回 INACTIVE(2)');
      assert.equal(inactiveState.foreground, true, 'visible 时 foreground 必须为 true');
      assert.ok(inactiveState.transitionEpoch > hiddenState.transitionEpoch, '再次切换状态必须继续递增 transitionEpoch');
    } finally {
      if (prevDocumentDesc) {
        Object.defineProperty(globalThis, 'document', prevDocumentDesc);
      } else {
        delete globalThis.document;
      }
    }

    const pressure = await AppLifecycle.getMemoryPressure(lifecycleCtx);
    assert.equal(pressure.level, 1, 'WASM 内存压力等级应为 NORMAL(1)');
    assert.equal(pressure.availableRatio, null);
    assert.equal(pressure.processResidentBytes, null);

    const launch = await AppLifecycle.getLaunchInfo(lifecycleCtx);
    assert.equal(launch.coldStart, true);
    assert.equal(launch.launchKind, 1);
    assert.equal(launch.sanitizedEntryName, 'wasm-app');

    // 1.2 app_connectivity 状态与代理凭据脱敏。
    const connEmptyCtx = await createCtx(connWasm, []);
    const connCtx = await createCtx(connWasm, ['app.connectivity.read']);
    await expectOfslError(AppConnectivity.getNetworkStatus(connEmptyCtx), OFSN_ERR_PERMISSION_DENIED, 'app_connectivity 缺权');
    const netStatus = await AppConnectivity.getNetworkStatus(connCtx);
    assert.equal(netStatus.state, 1);
    assert.equal(netStatus.transportKind, 5);
    assert.equal(netStatus.hasProxy, false);

    const proxyRes = await AppConnectivity.resolveProxy(connCtx, 'https://alice:topsecret@api.example.com:8443/v1');
    assert.equal(proxyRes.mode, 1, 'WASM 代理决议恒返回 DIRECT(1)');
    assert.equal(proxyRes.host, null);
    assert.equal(proxyRes.port, null);
    assert.equal(JSON.stringify(proxyRes).includes('alice'), false, '代理决议严禁泄露用户名');
    assert.equal(JSON.stringify(proxyRes).includes('topsecret'), false, '代理决议严禁泄露密码');
    await expectOfslError(
      AppConnectivity.resolveProxy(connCtx, 'ftp://example.com/file'),
      OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL,
      'app_connectivity 非法 scheme',
    );
    // B-5 跨端断言：畸形目标 URL 必拒 INVALID_TARGET_URL；畸形代理混淆 URI 在 WASM DIRECT 路径下严禁泄露凭据。
    for (const badTarget of ['http://user:pass@', 'https://:8080/nohost', 'https://openfsn.org/a%0d%0aX:1']) {
      await expectOfslError(
        AppConnectivity.resolveProxy(connCtx, badTarget),
        OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL,
        `app_connectivity 畸形 targetUrl (${badTarget})`,
      );
    }
    const malformedProxyLikeUri = 'http://secretuser:9999?x@proxy.corp:8080';
    const confusedTargetRes = await AppConnectivity.resolveProxy(connCtx, malformedProxyLikeUri);
    assert.equal(confusedTargetRes.mode, 1, 'WASM 沙箱不读系统代理环境变量，恒返回 DIRECT(1)');
    assert.equal(confusedTargetRes.host, null);
    assert.equal(confusedTargetRes.port, null);
    const confusedSerialized = JSON.stringify(confusedTargetRes);
    assert.equal(confusedSerialized.includes('secretuser'), false, '严禁泄露 secretuser');
    assert.equal(confusedSerialized.includes('9999'), false, '严禁泄露 9999');
    assert.equal(confusedSerialized.includes('proxy.corp'), false, '严禁泄露 proxy.corp');

    // 1.3 app_permissions 纯只读查询与浏览器真实探测（非浏览器默认诚实返 UNSUPPORTED，浏览器环境读 Notification 与只读快照）。
    const permEmptyCtx = await createCtx(permWasm, []);
    const permCtx = await createCtx(permWasm, ['app.permissions.query']);
    await expectOfslError(AppPermissions.queryStatus(permEmptyCtx, 'notifications'), OFSN_ERR_PERMISSION_DENIED, 'app_permissions 缺权');
    const nodeNotifPerm = await AppPermissions.queryStatus(permCtx, 'notifications');
    assert.equal(nodeNotifPerm.permissionName, 'notifications');
    assert.equal(nodeNotifPerm.status, 5, '非浏览器 Node 宿主缺少 Notification API 时应诚实返回 UNSUPPORTED(5)');
    assert.equal(nodeNotifPerm.canRequestInHostUi, false);
    const usbPerm = await AppPermissions.queryStatus(permCtx, 'usb');
    assert.equal(usbPerm.status, 5, 'Web USB 权限应为 UNSUPPORTED(5)');
    const supported = await AppPermissions.listSupportedPermissions(permCtx);
    assert.equal(supported.items.length, 10, '应完整列出 10 项已知权限描述符');

    const prevNotificationDesc = Object.getOwnPropertyDescriptor(globalThis, 'Notification');
    const prevPermSnapshotDesc = Object.getOwnPropertyDescriptor(globalThis, '__OFSL_PERMISSION_SNAPSHOT__');
    try {
      Object.defineProperty(globalThis, 'Notification', {
        value: { permission: 'default' },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, '__OFSL_PERMISSION_SNAPSHOT__', {
        value: { camera: 'granted' },
        configurable: true,
        writable: true,
      });
      const browserNotifPerm = await AppPermissions.queryStatus(permCtx, 'notifications');
      assert.equal(browserNotifPerm.status, 3, '浏览器 Notification.permission=default 时应返回 PROMPT(3)');
      assert.equal(browserNotifPerm.canRequestInHostUi, true);
      const browserCameraPerm = await AppPermissions.queryStatus(permCtx, 'camera');
      assert.equal(browserCameraPerm.status, 1, '只读权限快照 camera=granted 应返回 GRANTED(1)');
      assert.equal(browserCameraPerm.canRequestInHostUi, false);
    } finally {
      if (prevNotificationDesc) {
        Object.defineProperty(globalThis, 'Notification', prevNotificationDesc);
      } else {
        delete globalThis.Notification;
      }
      if (prevPermSnapshotDesc) {
        Object.defineProperty(globalThis, '__OFSL_PERMISSION_SNAPSHOT__', prevPermSnapshotDesc);
      } else {
        delete globalThis.__OFSL_PERMISSION_SNAPSHOT__;
      }
    }

    // 1.4 app_deeplink 19 项危险 Scheme 硬拒 + 合法脱敏 + openExternal -5 + getInitialLink 返空。
    assert.equal(FORBIDDEN_DEEPLINK_SCHEMES.length, 19);
    for (const scheme of FORBIDDEN_DEEPLINK_SCHEMES) {
      const uri = `${scheme}://evil.example/payload`;
      const checked = await AppDeeplink.validateUri(uri, {
        allowedSchemes: [scheme, 'https'],
        allowedHosts: null,
        maxUriBytes: null,
        allowCustomSchemes: true,
      });
      assert.equal(checked.valid, false, `危险 Scheme ${scheme} 即使进入白名单也必须硬拒`);
      assert.ok(typeof checked.rejectedReason === 'string' && checked.rejectedReason.length > 0);
    }
    const okLink = await AppDeeplink.validateUri('https://bob:secretpass@openfsn.org/docs?token=xyz', {
      allowedSchemes: ['https'],
      allowedHosts: ['openfsn.org'],
      maxUriBytes: 2048,
      allowCustomSchemes: false,
    });
    assert.equal(okLink.valid, true);
    assert.equal(okLink.scheme, 'https');
    assert.equal(okLink.host, 'openfsn.org');
    assert.equal(okLink.redactedUri?.includes('secretpass'), false, 'redactedUri 严禁保留密码');
    assert.equal(okLink.redactedUri?.includes('bob'), false, 'redactedUri 严禁保留用户名');
    // B-5 跨端断言：畸形代理/凭据混淆 URI 不得绕过白名单主机校验，且拒绝后严禁输出 redactedUri。
    const b5Denied = await AppDeeplink.validateUri('http://secretuser:9999?x@proxy.corp:8080', {
      allowedSchemes: ['http'],
      allowedHosts: ['proxy.corp'],
      maxUriBytes: 2048,
      allowCustomSchemes: false,
    });
    assert.equal(b5Denied.valid, false, 'B-5 畸形代理混淆 URI 必须被拒绝，不得将 ?x@proxy.corp 误认作白名单主机');
    assert.equal(b5Denied.rejectedReason, 'HOST_NOT_ALLOWED');
    assert.equal(b5Denied.redactedUri, null);

    const deeplinkCtx = await createCtx(deeplinkWasm, ['app.deeplink.open', 'app.deeplink.read']);
    await expectOfslError(
      AppDeeplink.openExternal(deeplinkCtx, 'https://openfsn.org/docs', {
        allowedSchemes: ['https'],
        allowedHosts: null,
        maxUriBytes: null,
        allowCustomSchemes: false,
      }),
      OFSN_ERR_NOT_SUPPORTED,
      'WASM app_deeplink.openExternal 返回 -5',
    );
    const initialLink = await AppDeeplink.getInitialLink(deeplinkCtx);
    assert.equal(initialLink.present, false);
    assert.equal(initialLink.redactedUri, null);

    // 验证浏览器 location.href 真实初始深链读取、凭据脱敏与危险 Scheme 硬拒。
    const prevLocationDesc = Object.getOwnPropertyDescriptor(globalThis, 'location');
    try {
      Object.defineProperty(globalThis, 'location', {
        value: { href: 'https://alice:secret@openfsn.org/launch?token=xyz' },
        configurable: true,
        writable: true,
      });
      const browserInitial = await AppDeeplink.getInitialLink(deeplinkCtx);
      assert.equal(browserInitial.present, true, '浏览器合法 https location.href 应被读取为初始深链');
      assert.equal(browserInitial.scheme, 'https');
      assert.equal(browserInitial.host, 'openfsn.org');
      assert.equal(browserInitial.redactedUri?.includes('alice'), false, '初始深链 redactedUri 严禁泄露用户名');
      assert.equal(browserInitial.redactedUri?.includes('secret'), false, '初始深链 redactedUri 严禁泄露密码');

      Object.defineProperty(globalThis, 'location', {
        value: { href: 'javascript:alert(1)' },
        configurable: true,
        writable: true,
      });
      const forbiddenInitial = await AppDeeplink.getInitialLink(deeplinkCtx);
      assert.equal(forbiddenInitial.present, false, '危险 Scheme 初始深链必须硬拒返空');
      assert.equal(forbiddenInitial.redactedUri, null);
    } finally {
      if (prevLocationDesc) {
        Object.defineProperty(globalThis, 'location', prevLocationDesc);
      } else {
        delete globalThis.location;
      }
    }

    // 1.5 app_shell 富剪贴板：缺权 -9、普通上下文传 requireForegroundFocus=false 仍报 -45007、受信任后台特权进 PAL -5、超限 -45001。
    const shellEmptyCtx = await createCtx(shellWasm, []);
    const clipCtx = await createCtx(shellWasm, ['app_shell.clipboard.read', 'app_shell.clipboard.write']);
    const bgClipCtx = await createCtx(shellWasm, [
      'app_shell.clipboard.read',
      'app_shell.clipboard.write',
      'app_shell.clipboard.background_access',
    ]);
    await expectOfslError(Clipboard.listFormats(shellEmptyCtx), OFSN_ERR_PERMISSION_DENIED, 'clipboard.listFormats 缺权');
    await expectOfslError(Clipboard.listFormats(clipCtx), OFSN_ERR_NOT_SUPPORTED, 'WASM clipboard.listFormats 返回 -5');
    await expectOfslError(
      Clipboard.writeHtml(clipCtx, '<p onclick="alert(1)">hello</p>', 'hello', null),
      OFSN_APP_SHELL_ERR_FOCUS_REQUIRED,
      'WASM clipboard.writeHtml 默认前台焦点门槛',
    );
    await expectOfslError(
      Clipboard.writeHtml(clipCtx, '<p onclick="alert(1)">hello</p>', 'hello', {
        maxBytes: 4096,
        requireForegroundFocus: false,
        stripExternalImages: true,
      }),
      OFSN_APP_SHELL_ERR_FOCUS_REQUIRED,
      'WASM 普通上下文传 requireForegroundFocus=false 仍必须报 FOCUS_REQUIRED',
    );
    await expectOfslError(
      Clipboard.writeHtml(bgClipCtx, '<p onclick="alert(1)">hello</p>', 'hello', {
        maxBytes: 4096,
        requireForegroundFocus: false,
        stripExternalImages: true,
      }),
      OFSN_ERR_NOT_SUPPORTED,
      'WASM 受信任后台特权 clipboard.writeHtml 经净化后进入 PAL 返回 -5',
    );
    await expectOfslError(
      Clipboard.writeHtml(clipCtx, 'x'.repeat(512), null, {
        maxBytes: 128,
        requireForegroundFocus: false,
        stripExternalImages: true,
      }),
      OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE,
      'WASM clipboard.writeHtml 超 maxBytes 必须拦截',
    );
    await expectOfslError(
      Clipboard.readHtml(clipCtx, null),
      OFSN_APP_SHELL_ERR_FOCUS_REQUIRED,
      'WASM clipboard.readHtml 默认前台焦点门槛',
    );
    await expectOfslError(
      Clipboard.readHtml(clipCtx, { maxBytes: 4096, requireForegroundFocus: false, stripExternalImages: true }),
      OFSN_APP_SHELL_ERR_FOCUS_REQUIRED,
      'WASM 普通上下文传 requireForegroundFocus=false 读 HTML 仍必须报 FOCUS_REQUIRED',
    );
    await expectOfslError(
      Clipboard.readHtml(bgClipCtx, { maxBytes: 4096, requireForegroundFocus: false, stripExternalImages: true }),
      OFSN_ERR_NOT_SUPPORTED,
      'WASM 受信任后台特权 clipboard.readHtml 进 PAL 返回 -5',
    );
  } finally {
    await destroyContexts(createdContexts);
  }
});

test('用例 2：secret_store 组合 WASM 覆盖 hardware_keystore 全闭环（含 ownerCleanup=0）与 device_biometrics', {
  timeout: 60_000,
}, async () => {
  const { HardwareKeyRef } = await importWebSdkModule('ofsl-secret-store/js/units/hardware_keystore/owners/HardwareKeyRef.js');
  const { HardwareKeystore } = await importWebSdkModule('ofsl-secret-store/js/units/hardware_keystore/owners/HardwareKeystore.js');
  const { DeviceBiometrics } = await importWebSdkModule('ofsl-secret-store/js/units/device_biometrics/owners/DeviceBiometrics.js');

  const ksWasm = await loadPackageWasm('hardware_keystore', 'ofsl_secret_store', 'ofsl-secret-store');
  const bioWasm = await loadPackageWasm('device_biometrics', 'ofsl_secret_store', 'ofsl-secret-store');

  const createdContexts = [];
  const createCtx = async (wasm, perms) => {
    const ctx = await wasm.createContext(perms);
    createdContexts.push(ctx);
    return ctx;
  };

  try {
    const ksUnboundCtx = await createCtx(ksWasm, ['secret.keystore.manage', 'secret.keystore.sign']);
    const ksCtx = await createCtx(ksWasm, [
      'secret.keystore.manage',
      'secret.keystore.sign',
      'secret.principal.principal-wasm-parity',
    ]);
    const bioEmptyCtx = await createCtx(bioWasm, []);
    const bioUnboundCtx = await createCtx(bioWasm, ['secret.biometrics.authenticate']);
    const bioCtx = await createCtx(bioWasm, [
      'secret.biometrics.authenticate',
      'secret.principal.principal-1',
    ]);

    // B-1 跨端断言：未绑定目标 principalId 的上下文调用 keystore/biometrics 必须 fail-closed 拒止 PERMISSION_DENIED。
    await expectOfslError(
      HardwareKeyRef.generateKey(ksUnboundCtx, {
        alias: 'wasm-unbound-key',
        principalId: 'principal-wasm-parity',
        algorithm: 1,
        requireBiometric: false,
        overwrite: true,
      }),
      OFSN_ERR_PERMISSION_DENIED,
      'WASM hardware_keystore 未绑主体 generateKey 必须拒止 PERMISSION_DENIED',
    );
    await expectOfslError(
      HardwareKeyRef.openKey(ksUnboundCtx, 'wasm-unbound-key', 'principal-wasm-parity'),
      OFSN_ERR_PERMISSION_DENIED,
      'WASM hardware_keystore 未绑主体 openKey 必须拒止 PERMISSION_DENIED',
    );
    await expectOfslError(
      HardwareKeystore.deleteKey(ksUnboundCtx, 'wasm-unbound-key', 'principal-wasm-parity'),
      OFSN_ERR_PERMISSION_DENIED,
      'WASM hardware_keystore 未绑主体 deleteKey 必须拒止 PERMISSION_DENIED',
    );
    await expectOfslError(
      HardwareKeyRef.generateKey(ksCtx, {
        alias: 'wasm-cross-principal-key',
        principalId: 'principal-other',
        algorithm: 1,
        requireBiometric: false,
        overwrite: true,
      }),
      OFSN_ERR_PERMISSION_DENIED,
      'WASM hardware_keystore 跨主体 principalId 必须拒止 PERMISSION_DENIED',
    );

    // 2.1 hardware_keystore ECDSA_P256 与 ED25519 完整闭环。
    for (const [algorithm, alias] of [[1, 'wasm-ecdsa-key'], [2, 'wasm-ed25519-key']]) {
      const principalId = 'principal-wasm-parity';
      const createdRef = await HardwareKeyRef.generateKey(ksCtx, {
        alias,
        principalId,
        algorithm,
        requireBiometric: false,
        overwrite: true,
      });
      const openedRef = await HardwareKeyRef.openKey(ksCtx, alias, principalId);
      const pubInfo = await openedRef.getPublicKey(ksCtx);
      assert.equal(pubInfo.alias, alias);
      assert.equal(pubInfo.principalId, principalId);
      assert.equal(pubInfo.algorithm, algorithm);
      assert.equal(pubInfo.exportable, false, '硬件密钥必须不可导出');
      assert.equal(pubInfo.protectionLevel, 1, 'WASM 降级会话密钥库保护级别应为 SOFTWARE_ISOLATED(1)');
      assert.ok(pubInfo.publicKeySpkiBase64.length >= 32);

      const payload = utf8Encoder.encode(`ofsl-wasm-keystore-payload-${alias}`);
      const sig = await openedRef.sign(ksCtx, payload, {
        reason: 'wasm-parity-test',
        sessionContext: 'sess-01',
        allowDevicePinFallback: false,
      });
      assert.equal(sig.algorithm, algorithm);
      assert.ok(sig.signCounter >= 1n);
      assert.match(sig.signatureHex, /^[0-9a-f]+$/u);

      const verifiedOk = await HardwareKeystore.verify(pubInfo.publicKeySpkiBase64, algorithm, payload, sig.signatureHex);
      assert.equal(verifiedOk.valid, true, `${alias} 离线纯值验签必须通过`);
      assert.equal(verifiedOk.algorithm, algorithm);

      const tampered = utf8Encoder.encode(`ofsl-wasm-keystore-tampered-${alias}`);
      const verifiedBad = await HardwareKeystore.verify(pubInfo.publicKeySpkiBase64, algorithm, tampered, sig.signatureHex);
      assert.equal(verifiedBad.valid, false, `${alias} 篡改载荷验签必须失败`);

      await openedRef.closeKey();
      await createdRef.closeKey();

      const deleted = await HardwareKeystore.deleteKey(ksCtx, alias, principalId);
      assert.equal(deleted, true, `${alias} deleteKey 必须返回 true`);
      await expectOfslError(
        HardwareKeyRef.openKey(ksCtx, alias, principalId),
        OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND,
        `${alias} 删除后再次 openKey 必须报 KEY_NOT_FOUND`,
      );
    }

    // 直接核验 WASM 导出 ofsn_hardware_keystore_owner_cleanup 返回 0 (OFSN_OK)。
    const cleanupFn = ksWasm.getExport('ofsn_hardware_keystore_owner_cleanup');
    assert.equal(typeof cleanupFn, 'function', 'WASM 模块必须导出 ofsn_hardware_keystore_owner_cleanup');
    assert.equal(cleanupFn(), 0, 'ofsn_hardware_keystore_owner_cleanup 必须返回 0 (OFSN_OK)');

    // 2.2 device_biometrics 能力探测与签名拒止边界。
    await expectOfslError(DeviceBiometrics.getCapabilities(bioEmptyCtx), OFSN_ERR_PERMISSION_DENIED, 'device_biometrics 缺权');
    const caps = await DeviceBiometrics.getCapabilities(bioCtx);
    assert.equal(caps.available, false);
    assert.equal(caps.enrolled, false);
    assert.equal(caps.biometricKind, 7, 'WASM 生物识别类别应为 WEBAUTHN_PLATFORM(7)');
    assert.equal(caps.authLevel, 1, 'WASM 未接入桥接时 authLevel 应为 UNAVAILABLE(1)');
    assert.equal(caps.hardwareKeySignSupported, false);
    assert.equal(caps.webAuthnBridge, false);

    await expectOfslError(
      DeviceBiometrics.authenticateAndSign(bioUnboundCtx, {
        challengeHex: '00112233445566778899aabbccddeeff',
        keyAlias: 'bio-key',
        principalId: 'principal-1',
        sessionContext: 'sess-1',
        reason: 'unbound-principal',
        allowDevicePinFallback: false,
      }),
      OFSN_ERR_PERMISSION_DENIED,
      'WASM device_biometrics 未绑主体 authenticateAndSign 必须拒止 PERMISSION_DENIED',
    );
    await expectOfslError(
      DeviceBiometrics.authenticateAndSign(bioCtx, {
        challengeHex: '00112233445566778899aabbccddeeff',
        keyAlias: 'bio-key',
        principalId: 'principal-other',
        sessionContext: 'sess-1',
        reason: 'cross-principal',
        allowDevicePinFallback: false,
      }),
      OFSN_ERR_PERMISSION_DENIED,
      'WASM device_biometrics 跨主体 authenticateAndSign 必须拒止 PERMISSION_DENIED',
    );
    await expectOfslError(
      DeviceBiometrics.authenticateAndSign(bioCtx, {
        challengeHex: '0123456789abcdef',
        keyAlias: 'bio-key',
        principalId: 'principal-1',
        sessionContext: 'sess-1',
        reason: 'short-challenge',
        allowDevicePinFallback: false,
      }),
      OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE,
      '短 challenge (<16 字节) 必须先报 INVALID_CHALLENGE',
    );
    await expectOfslError(
      DeviceBiometrics.authenticateAndSign(bioCtx, {
        challengeHex: '00112233445566778899aabbccddeeff',
        keyAlias: 'bio-key',
        principalId: 'principal-1',
        sessionContext: 'sess-1',
        reason: 'wasm-unbridged',
        allowDevicePinFallback: false,
      }),
      OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE,
      'WASM 无 WebAuthn 桥接时必须报 BIOMETRICS_UNAVAILABLE',
    );
  } finally {
    await destroyContexts(createdContexts);
  }
});

test('用例 3：hardware_peripherals 5 方法与 hardware.Power.listBatteries 在 WASM 均返回 -5', {
  timeout: 60_000,
}, async () => {
  const { HardwarePeripherals } = await importWebSdkModule('ofsl-hardware/js/units/hardware_peripherals/owners/HardwarePeripherals.js');
  const { Power } = await importWebSdkModule('ofsl-hardware/js/owners/Power.js');

  const periWasm = await loadPackageWasm('hardware_peripherals', 'ofsl_hardware_peripherals', 'ofsl-hardware');
  const hwWasm = await loadPackageWasm('hardware', 'ofsl_hardware', 'ofsl-hardware');

  const createdContexts = [];
  const createCtx = async (wasm, perms) => {
    const ctx = await wasm.createContext(perms);
    createdContexts.push(ctx);
    return ctx;
  };

  try {
    const periEmptyCtx = await createCtx(periWasm, []);
    const periCtx = await createCtx(periWasm, ['hardware.peripherals.read']);
    const powerEmptyCtx = await createCtx(hwWasm, []);
    const powerCtx = await createCtx(hwWasm, ['hardware.power.read']);

    const peripheralCalls = [
      ['listHidAndUsb', () => HardwarePeripherals.listHidAndUsb(periCtx), () => HardwarePeripherals.listHidAndUsb(periEmptyCtx)],
      ['listAudioEndpoints', () => HardwarePeripherals.listAudioEndpoints(periCtx), () => HardwarePeripherals.listAudioEndpoints(periEmptyCtx)],
      ['listVideoCaptureDevices', () => HardwarePeripherals.listVideoCaptureDevices(periCtx), () => HardwarePeripherals.listVideoCaptureDevices(periEmptyCtx)],
      ['listSensors', () => HardwarePeripherals.listSensors(periCtx), () => HardwarePeripherals.listSensors(periEmptyCtx)],
      ['listPeripheralSummary', () => HardwarePeripherals.listPeripheralSummary(periCtx), () => HardwarePeripherals.listPeripheralSummary(periEmptyCtx)],
    ];
    for (const [name, callWithPerm, callWithoutPerm] of peripheralCalls) {
      await expectOfslError(callWithoutPerm(), OFSN_ERR_PERMISSION_DENIED, `hardware_peripherals.${name} 缺权`);
      await expectOfslError(callWithPerm(), OFSN_ERR_NOT_SUPPORTED, `WASM hardware_peripherals.${name} 返回 -5`);
    }

    await expectOfslError(Power.listBatteries(powerEmptyCtx), OFSN_ERR_PERMISSION_DENIED, 'hardware.Power.listBatteries 缺权');
    await expectOfslError(Power.listBatteries(powerCtx), OFSN_ERR_NOT_SUPPORTED, 'WASM hardware.Power.listBatteries 返回 -5');
  } finally {
    await destroyContexts(createdContexts);
  }
});

test('用例 4：platform.Environment.info 在 WASM 返回有效降级只读摘要', {
  timeout: 60_000,
}, async () => {
  const { Environment } = await importWebSdkModule('ofsl-platform/js/owners/Environment.js');
  const platformWasm = await loadPackageWasm('platform', 'ofsl_platform', 'ofsl-platform');

  const createdContexts = [];
  try {
    const emptyCtx = await platformWasm.createContext([]);
    createdContexts.push(emptyCtx);
    const envCtx = await platformWasm.createContext(['platform.environment.info.read']);
    createdContexts.push(envCtx);

    await expectOfslError(Environment.info(emptyCtx, null), OFSN_ERR_PERMISSION_DENIED, 'platform.Environment.info 缺权');

    const res = await Environment.info(envCtx, null);
    assert.equal(res.meta.source, 6, 'WASM meta.source 必须为 WEB(6)');
    assert.equal(res.meta.coverage, 2, 'WASM meta.coverage 必须为 DEGRADED(2)');
    assert.ok(Array.isArray(res.data.preferredLanguages) && res.data.preferredLanguages.includes('en-US'));
    assert.equal(res.data.timeZoneId, 'UTC');
    assert.equal(res.data.lineEnding, '\n');
  } finally {
    await destroyContexts(createdContexts);
  }
});
