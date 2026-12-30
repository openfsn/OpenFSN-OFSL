import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');

const providerModulePath = path.join(root, 'packages/ofsl-runtime/dist/network-provider.js');
const providerTypesPath = path.join(root, 'packages/ofsl-runtime/dist/network-provider.d.ts');
const palHeaderPath = path.join(root, 'cpp/pal/network/network_provider.hpp');
const palSourcePath = path.join(root, 'cpp/pal/network/network_provider.cpp');

async function loadProviderModule() {
  return import(pathToFileUrl(providerModulePath));
}

function pathToFileUrl(filePath) {
  return new URL(`file://${filePath.replaceAll('\\', '/')}`).href;
}

test('Provider SPI 的真实 runtime 入口导出固定 mode、resolver、factory 与 unit provider', async () => {
  assert.ok(existsSync(providerModulePath), `缺少 runtime Provider SPI：${providerModulePath}`);
  assert.ok(existsSync(providerTypesPath), `缺少 runtime Provider 类型声明：${providerTypesPath}`);
  const provider = await loadProviderModule();
  assert.deepEqual(provider.NETWORK_PROVIDER_MODES, [
    'auto',
    'native',
    'browser',
    'host_bridge',
    'direct',
    'webtransport_gateway',
    'websocket_gateway',
  ]);
  assert.equal(typeof provider.NetworkProviderResolver, 'function');
  assert.equal(typeof provider.NetworkProviderFactory, 'function');
  assert.equal(typeof provider.NetworkUnitProvider, 'function');
});

test('resolver 对 native 与 Standard Web auto 采用确定性顺序，明确 mode 不回落', async () => {
  const { NetworkProviderResolver } = await loadProviderModule();
  const resolver = new NetworkProviderResolver({
    availability: {
      native: false,
      browser: false,
      host_bridge: true,
      direct: true,
      webtransport_gateway: true,
      websocket_gateway: true,
    },
  });

  const native = resolver.resolve('network_capability', 'native', 'auto', {
    permissions: ['network.capability.read'],
  });
  assert.equal(native.resolved, null);
  assert.deepEqual(native.attempts.map((attempt) => attempt.mode), ['native']);
  assert.equal(native.error.code, -5);

  const web = resolver.resolve('network_http', 'standard_web', 'auto', {
    permissions: ['network.http.execute'],
  });
  assert.equal(web.resolved, 'host_bridge');
  assert.deepEqual(web.attempts.map((attempt) => attempt.mode), ['browser', 'host_bridge']);

  const explicit = resolver.resolve('network_http', 'standard_web', 'browser', {
    permissions: ['network.http.execute'],
  });
  assert.equal(explicit.resolved, null);
  assert.deepEqual(explicit.attempts.map((attempt) => attempt.mode), ['browser']);
  assert.equal(explicit.error.code, -5);
});

test('resolver 在授权拒绝时 fail-closed，不得自动换路；决策 identity 必须脱敏', async () => {
  const { NetworkProviderResolver } = await loadProviderModule();
  const resolver = new NetworkProviderResolver({ availability: { native: true, browser: true } });
  const decision = resolver.resolve('network_capability', 'native', 'native', {
    permissions: [],
  });
  assert.equal(decision.resolved, null);
  assert.deepEqual(decision.attempts.map((attempt) => attempt.mode), ['native']);
  assert.equal(decision.error.code, -9);
  assert.equal(decision.identity, null);

  const allowed = resolver.resolve('network_capability', 'native', 'native', {
    permissions: ['network.capability.read'],
  });
  assert.equal(allowed.resolved, 'native');
  assert.equal(allowed.identity.mode, 'native');
  assert.doesNotMatch(JSON.stringify(allowed.identity), /https?:|[?&](?:token|key|secret)=|password/i);
});

test('factory 只创建 unit-local provider，identity/capabilities 脱敏且 dispose 幂等', async () => {
  const { NetworkProviderFactory, NetworkProviderResolver } = await loadProviderModule();
  const resolver = new NetworkProviderResolver({ availability: { native: true } });
  const decision = resolver.resolve('network_capability', 'native', 'native', {
    permissions: ['network.capability.read'],
  });
  const provider = new NetworkProviderFactory().create('network_capability', { handle: 99 }, decision);
  assert.deepEqual(provider.identity(), decision.identity);
  assert.deepEqual(provider.capabilities(), {
    unit: 'network_capability',
    provider: decision.identity,
    operations: ['info'],
    limitations: decision.identity.limitations,
  });
  provider.dispose();
  provider.dispose();
  assert.throws(() => provider.identity(), (error) => error?.code === -4);
  assert.throws(() => provider.capabilities(), (error) => error?.code === -4);
});

test('unit capability snapshot 覆盖 network_http 的 open，授权匹配真实 declaration scope', async () => {
  const { NetworkProviderFactory, NetworkProviderResolver } = await loadProviderModule();
  const resolver = new NetworkProviderResolver({ availability: { browser: true } });
  const allowed = resolver.resolve('network_http', 'standard_web', 'browser', {
    permissions: ['network.http.open'],
  });
  assert.equal(allowed.resolved, 'browser');
  const provider = new NetworkProviderFactory().create('network_http', null, allowed);
  assert.deepEqual(provider.capabilities().operations, ['open']);
  provider.dispose();

  const denied = resolver.resolve('network_http', 'standard_web', 'browser', {
    permissions: [],
  });
  assert.equal(denied.resolved, null);
  assert.equal(denied.error.code, -9);

  const invented = resolver.resolve('network_http', 'standard_web', 'browser', {
    permissions: ['network.http.use'],
  });
  assert.equal(invented.resolved, null);
  assert.equal(invented.error.code, -9);
});

test('未实现 Gateway 不得使用 SDK context permission 冒充外部 Gateway scope', async () => {
  const { NetworkProviderResolver } = await loadProviderModule();
  const resolver = new NetworkProviderResolver({ availability: { webtransport_gateway: true } });
  const decision = resolver.resolve('network_capability', 'standard_web', 'webtransport_gateway', {
    permissions: ['network.capability.read'],
  });
  assert.equal(decision.resolved, null);
  assert.equal(decision.error.code, -5);
});

test('C++ PAL 只包含 internal SPI，不形成 NetworkRuntime、第三方协议或跨 unit handle', () => {
  assert.ok(existsSync(palHeaderPath), `缺少 C++ Provider PAL header：${palHeaderPath}`);
  assert.ok(existsSync(palSourcePath), `缺少 C++ Provider PAL source：${palSourcePath}`);
  const source = `${readFileSync(palHeaderPath, 'utf8')}\n${readFileSync(palSourcePath, 'utf8')}`;
  for (const symbol of ['NetworkProviderResolver', 'NetworkProviderFactory', 'NetworkUnitProvider']) {
    assert.match(source, new RegExp(`\\b${symbol}\\b`), `PAL 缺少 ${symbol}`);
  }
  assert.doesNotMatch(source, /NetworkRuntime|boost::asio|libcurl|WinSock|websocketpp|curl_easy|raw_handle|wasm_handle/i);
  assert.match(source, /OFSN_ERR_NOT_SUPPORTED/);
  assert.match(source, /OFSN_ERR_PERMISSION_DENIED/);
  assert.match(source, /authorizedOperations/);
  assert.match(source, /const ofsl::runtime::ContextLease& context/, 'PAL 必须接收所属 Runtime 验证的 Context 租约');
  assert.match(source, /context\.hasPermission\(permission, &allowed\)/, 'PAL factory 必须经所属 Runtime 复核 operation permission');
  assert.doesNotMatch(source, /ofsn_context_has_permission\(/, '共享 Provider 不得用本地表查询外来裸 Context');
  assert.doesNotMatch(source, /\(void\)context/, 'PAL factory 不得忽略受控 Provider context seam');
  assert.match(source, /unit == NetworkUnitId::Capability/, '内置默认 availability 必须只暴露已实现的 capability unit');
});
