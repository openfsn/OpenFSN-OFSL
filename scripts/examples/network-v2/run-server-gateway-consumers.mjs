import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { findArtifact, resolveNetworkArtifactDir, resolveNetworkPackageArtifacts, resolveNetworkV2ReleaseVersion, runConsumers } from './run-consumers.mjs';
import { assertRegularFilePath } from '../../release/lib/release-utils.mjs';
import { loadOfslPackagePlan } from '../../lib/ofsl-package-plan-loader.mjs';
import { verifyConsumerDependencies } from '../run-source-free-ts-wasm-module.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

export function verifyGatewayDependency({ artifact } = {}) {
  const descriptor = path.resolve(root, 'examples/network-v2/packages/@openfsn/ofsl-network-server/example.json');
  const dependency = JSON.parse(readFileSync(descriptor, 'utf8')).gatewayDependency;
  if (!dependency || !/^[a-f0-9]{40}$/u.test(dependency.sourceCommit) || !/^[a-f0-9]{64}$/u.test(dependency.sha256)) {
    throw new Error('Gateway 依赖缺少受管源码或包摘要');
  }
  const artifactPath = artifact ?? findArtifact('openfsn-ofsl-network-gateway', dependency.version);
  assertRegularFilePath(path.relative(root, artifactPath));
  if (sha256(artifactPath) !== dependency.sha256) throw new Error('Gateway 依赖原始包摘要不匹配');
  return { ...dependency, artifactPath };
}

export async function runServerGatewayConsumers(args = process.argv.slice(2), options = {}) {
  const packagePlan = options.packagePlan ?? loadOfslPackagePlan({ rootDir: root });
  const server = runConsumers(['--lane', 'server', ...args], { ...options, packagePlan });
  if (server.status !== 'pass') return { status: server.status, server, gateway: null };
  const gateway = runGatewayPackageSmoke(resolveNetworkV2ReleaseVersion(args), { packagePlan, artifactDir: resolveNetworkArtifactDir(args) });
  return { status: gateway.status === 'pass' ? 'pass' : gateway.status, server, gateway };
}

export function resolveGatewayOfslArtifacts(releaseVersion, packagePlan = loadOfslPackagePlan({ rootDir: root }), artifactDir) {
  resolveNetworkV2ReleaseVersion(['--release-version', releaseVersion]);
  return resolveNetworkPackageArtifacts(releaseVersion, ['@openfsn/ofsl-network-server', '@openfsn/ofsl-network', '@openfsn/ofsl-runtime'],
    { packagePlan, artifactDir, module: 'network_server' });
}

export function runGatewayPackageSmoke(releaseVersion, { packagePlan = loadOfslPackagePlan({ rootDir: root }), artifactDir } = {}) {
  resolveNetworkV2ReleaseVersion(['--release-version', releaseVersion]);
  const dependency = verifyGatewayDependency();
  const ofslPackages = resolveGatewayOfslArtifacts(releaseVersion, packagePlan, artifactDir);
  const runRoot = path.resolve(root, 'temp/network-v2/gateway-consumer', `${Date.now()}-${process.pid}`);
  mkdirSync(runRoot, { recursive: true });
  const artifacts = [dependency.artifactPath, ...ofslPackages.map(({ artifact }) => artifact)];
  writeFileSync(path.resolve(runRoot, 'package.json'), `${JSON.stringify({ name: 'ofsl-network-gateway-consumer', private: true, type: 'module' }, null, 2)}\n`, 'utf8');
  writeFileSync(path.resolve(runRoot, 'smoke.mjs'), gatewaySmokeSource(), 'utf8');
  const npmCli = process.platform === 'win32' ? path.resolve(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js') : null;
  if (npmCli && !existsSync(npmCli)) return { status: 'blocked', reason: `缺少 npm-cli.js：${npmCli}`, runRoot };
  const cache = path.resolve(runRoot, '.npm-cache');
  mkdirSync(cache, { recursive: true });
  const install = spawnSync(npmCli ? process.execPath : 'npm', [
    ...(npmCli ? [npmCli] : []), 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund',
    '--workspaces=false', '--install-links=false', '--package-lock=true', '--cache', cache, '--prefix', runRoot,
    ...artifacts,
  ], { cwd: runRoot, encoding: 'utf8', windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024 });
  if (install.error || install.status !== 0) return { status: 'fail', reason: install.stderr || install.stdout || install.error?.message, runRoot, dependency };
  const packages = [{ identity: { name: dependency.name, version: dependency.version } }, ...ofslPackages]
    .map(({ identity, dependencies }) => {
      const { name, version } = identity;
      const file = path.resolve(runRoot, 'node_modules', name, 'package.json');
      assertRegularFilePath(path.relative(root, file));
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      if (manifest.name !== name || manifest.version !== version) throw new Error(`Gateway 消费包身份漂移：${name}`);
      if (dependencies) verifyConsumerDependencies(manifest, dependencies, `Gateway ${name}`);
      return { name, version, manifestSha256: sha256(file) };
    });
  for (const [relativePath, expected] of Object.entries(dependency.files)) {
    const file = path.resolve(runRoot, 'node_modules', dependency.name, relativePath);
    assertRegularFilePath(path.relative(root, file));
    if (sha256(file) !== expected) throw new Error(`Gateway 安装内容与冻结源码不匹配：${relativePath}`);
  }
  const lockFile = path.resolve(runRoot, 'package-lock.json');
  assertRegularFilePath(path.relative(root, lockFile));
  if (/workspace:|"link"\s*:\s*true/u.test(readFileSync(lockFile, 'utf8'))) throw new Error('Gateway 安装不得引用 workspace 或 link');
  const artifactsEvidence = artifacts.map((file) => ({ path: file, sha256: sha256(file) }));
  const execution = spawnSync(process.execPath, [path.resolve(runRoot, 'smoke.mjs')], {
    cwd: runRoot, encoding: 'utf8', windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
  });
  if (execution.error || execution.status !== 0) return { status: 'fail', reason: execution.stderr || execution.stdout || execution.error?.message, runRoot, dependency, packages, artifacts: artifactsEvidence };
  const result = JSON.parse(execution.stdout.trim().split(/\r?\n/u).at(-1));
  return { status: result.status === 'pass' ? 'pass' : 'fail', result, runRoot, dependency, packages, artifacts: artifactsEvidence, lockSha256: sha256(lockFile) };
}

function gatewaySmokeSource() {
  return `import assert from 'node:assert/strict';
import { createNetworkGateway } from '@openfsn/ofsl-network-gateway';
import { configureOfslRuntime, createBrowserNetworkServerModuleFactory, loadOfslWasm } from '@openfsn/ofsl-runtime';
import { IPAddress, IPEndpoint, IPFamily, NetworkOperationOptions, NetworkProviderMode } from '@openfsn/ofsl-network';
import { NetworkListenOptions, NetworkServerLimits, NetworkServerPlacement, NetworkServerProtocol, NetworkServerReadOptions, Server } from '@openfsn/ofsl-network-server';

const token = 'package-smoke-token';
const observations = {};
const audit = [];
const gateway = createNetworkGateway({
  protocolVersion: 'ofsl-network-gateway/1', managementEndpoint: { host: '127.0.0.1', port: 0 },
  dataEndpoints: [{ transport: 'websocket', host: '127.0.0.1', port: 0 }], auth: { secretRef: 'smoke/token' },
  listenerAllowlist: [{ protocol: 'http', hosts: ['127.0.0.1'], ports: [0], allowLoopback: true }],
  destinationRules: { allowedHosts: ['example.test'], allowedPorts: [443], denyPrivate: true },
  dnsPolicy: { recheck: true, denyPrivate: true },
  quota: { maxConnections: 2, maxListeners: 1, maxSessions: 2, maxFrameBytes: 65536, idleTimeoutMs: 5000 },
  policyRevision: 'package-smoke-1',
}, { secretProvider: { async resolve(reference) { assert.equal(reference, 'smoke/token'); return token; } }, auditSink: { record(event) { audit.push(event); } } });

let listener; let session; let context; let deniedContext; let deployment; let actualPlacement;
try {
  const info = await gateway.start();
  deployment = { managementEndpoint: info.managementEndpoint, dataEndpoints: info.dataEndpoints, protocol: info.protocolVersion, policyRevision: gateway.health().policyRevision };
  assert.equal((await fetch(info.managementEndpoint + '/health')).status, 401);
  observations.managementDenied = true;
  const authorizedHealth = await fetch(info.managementEndpoint + '/health', { headers: { authorization: 'Bearer ' + token } });
  assert.equal(authorizedHealth.status, 200);
  assert.equal((await authorizedHealth.json()).readiness, 'ready');
  const deniedSocket = new WebSocket(info.dataEndpoints[0]);
  let denialTimer;
  const deniedClose = new Promise((resolve, reject) => {
    denialTimer = setTimeout(() => { deniedSocket.close(); reject(new Error('Gateway 鉴权拒绝超时')); }, 5000);
    deniedSocket.addEventListener('open', () => deniedSocket.send(JSON.stringify({ type: 'authenticate', protocolVersion: info.protocolVersion, token: 'wrong-fixture-token' })), { once: true });
    deniedSocket.addEventListener('close', (event) => resolve(event.code), { once: true });
    deniedSocket.addEventListener('error', reject, { once: true });
  });
  try { assert.equal(await deniedClose, 1008); } finally { clearTimeout(denialTimer); }
  observations.tokenDenied = true;
  configureOfslRuntime({ moduleFactories: { network_server: createBrowserNetworkServerModuleFactory({ gatewayUrl: info.dataEndpoints[0], token }) } });
  const wasm = await loadOfslWasm('network_server');
  context = await wasm.createContext(['network.server.listen', 'network.server.accept', 'network.server.read', 'network.server.write', 'network.server.close']);
  const endpoint = new IPEndpoint({ address: new IPAddress({ family: IPFamily.IPV4, value: '127.0.0.1', scopeId: null }), port: 0 });
  const listenOptions = new NetworkListenOptions({
    protocol: NetworkServerProtocol.HTTP, endpoint, placement: NetworkServerPlacement.GATEWAY, tls: null,
    provider: NetworkProviderMode.WEBSOCKET_GATEWAY,
    limits: new NetworkServerLimits({ maxSessions: 2, maxFrameBytes: 65536n, idleTimeoutMs: 5000, acceptTimeoutMs: 5000 }),
  });
  deniedContext = await wasm.createContext([]);
  await assert.rejects(() => Server.listen(deniedContext, listenOptions), (error) => error.code === -9);
  assert.equal(gateway.health().activeListeners, 0);
  observations.sdkPermissionDeniedWithoutListener = true;
  listener = await Server.listen(context, listenOptions);
  await assert.rejects(() => Server.listen(context, listenOptions), (error) => error.code === -9 && /quota/u.test(error.message));
  assert.equal(gateway.health().activeListeners, 1);
  observations.quotaDenied = true;
  const listenerInfo = await listener.info(context);
  actualPlacement = listenerInfo.actualPlacement;
  assert.equal(actualPlacement, NetworkServerPlacement.GATEWAY);
  const accepted = listener.accept(context, new NetworkOperationOptions({ timeoutMs: 5000, provider: NetworkProviderMode.WEBSOCKET_GATEWAY }));
  const responsePromise = fetch('http://' + listenerInfo.endpoint.address.value + ':' + listenerInfo.endpoint.port + '/package-smoke', { method: 'POST', body: 'request' });
  session = await accepted;
  const frame = await session.read(context, new NetworkServerReadOptions({ maxBytes: 65536, timeoutMs: 5000 }));
  assert.equal(frame.kind, 'http_request'); assert.equal(frame.target, '/package-smoke');
  await session.write(context, { kind: 'http_response', requestId: frame.requestId, status: 202, headers: { entries: [] }, data: new TextEncoder().encode('accepted'), end: true }, null);
  const response = await responsePromise; assert.equal(response.status, 202); assert.equal(await response.text(), 'accepted');
  observations.httpRoundTrip = true;
} finally {
  try {
    if (session) await session.dispose();
    if (listener) await listener.dispose();
    if (context) await context.destroy();
    if (deniedContext) await deniedContext.destroy();
  } finally { await gateway.stop({ graceMs: 1000 }); }
}
const deadline = Date.now() + 1000;
while (gateway.health().activeConnections !== 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
const cleaned = gateway.health();
assert.equal(cleaned.readiness, 'stopped');
assert.equal(cleaned.activeConnections, 0); assert.equal(cleaned.activeListeners, 0); assert.equal(cleaned.activeSessions, 0);
assert.equal(JSON.stringify(audit).includes(token), false);
observations.resourcesReclaimed = true;
process.stdout.write(JSON.stringify({ status: 'pass', packageFirst: true, protocol: 'http', actualPlacement, deployment, observations, finalHealth: cleaned }) + '\\n');
`;
}

async function main(args = process.argv.slice(2)) {
  try {
    const output = await runServerGatewayConsumers(args);
    process.stdout.write(`${JSON.stringify(output)}\n`);
    return output.status === 'pass' ? 0 : output.status === 'blocked' ? 3 : 1;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) process.exitCode = await main();
