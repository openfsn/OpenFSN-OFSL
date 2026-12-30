import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { assertIndependentInstallManifest, assertOfflineArchiveDependencies, buildIndependentInstallArtifacts, buildIndependentInstallPackageJson } from './check-independent-install.mjs';
import { buildPnpmOfflineInstallInvocation, resolvePnpmPackageManager } from '../framework/pnpmOfficial.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { npmArtifactFileName } from '../../scripts/sdk/sdk-packages.mjs';
import { readNpmPackageMetadata } from '../../scripts/release/lib/npm-package-metadata.mjs';

import * as smokeModel from './independent-install-smoke-model.mjs';
const { buildIndependentInstallSmoke } = smokeModel;

test('独立安装消费者只接受 sandbox 内 tgz，并固定受控 pnpm 离线入口', () => {
  const root = resolve(import.meta.dirname, '../..');
  const consumerRoot = mkRepoTempDir(root, ['tests', 'build', 'independent-install-surface'], 'consumer');
  if (lstatSync(consumerRoot).isSymbolicLink() || realpathSync(consumerRoot) !== consumerRoot) throw new Error('独立安装测试目录不允许链接');
  const artifactsRoot = resolve(consumerRoot, 'artifacts');
  mkdirSync(artifactsRoot);
  const archive = resolve(artifactsRoot, 'openfsn-ofsl-runtime-2.12.0.tgz');
  writeFileSync(archive, 'fixture archive bytes\n');
  const staged = { '@openfsn/ofsl-runtime': archive };
  const packageManager = resolvePnpmPackageManager(root);
  const manifest = buildIndependentInstallPackageJson(staged, packageManager);
  writeFileSync(resolve(consumerRoot, 'package.json'), `${JSON.stringify(manifest)}\n`);
  try {
    assert.deepEqual(manifest.dependencies, { '@openfsn/ofsl-runtime': 'file:./artifacts/openfsn-ofsl-runtime-2.12.0.tgz' });
    assert.deepEqual(manifest.pnpm.overrides, manifest.dependencies);
    assert.equal(manifest.packageManager, packageManager);
    assert.doesNotThrow(() => assertOfflineArchiveDependencies(manifest, consumerRoot));
    for (const spec of ['file:../../..', 'file:./artifacts/runtime-directory', 'file:./node_modules/runtime.tgz',
      'file:./artifacts/../../outside.tgz', 'workspace:*', resolve(archive)]) {
      assert.throws(() => assertOfflineArchiveDependencies({ ...manifest, dependencies: {
        '@openfsn/ofsl-runtime': spec,
      }, pnpm: undefined }, consumerRoot), /tgz|只允许|必须来自|path dependency/u, spec);
    }
    assert.throws(() => assertOfflineArchiveDependencies({ ...manifest, dependencies: {
      [manifest.name]: 'file:./artifacts/openfsn-ofsl-runtime-2.12.0.tgz',
    }, pnpm: undefined }, consumerRoot), /不得依赖自身 package/u);
    assert.throws(() => assertOfflineArchiveDependencies({ ...manifest, pnpm: { overrides: {
      '@openfsn/ofsl-runtime': 'file:../../..',
    } } }, consumerRoot), /override 必须精确复用/u);
    const invocation = buildPnpmOfflineInstallInvocation({ targetDirectory: consumerRoot, startDirectory: root });
    assert.equal(invocation.cwd, consumerRoot);
    assert.ok(invocation.args.includes('--offline'));
    assert.ok(invocation.args.includes('--ignore-workspace'));
    assert.ok(invocation.args.includes('--ignore-scripts'));
    assert.ok(invocation.args.includes(resolve(consumerRoot, '.pnpm-store')));
  } finally {
    cleanupRepoTempDir(root, consumerRoot);
  }
});

test('安装消费者按原包计划选择独立版本，suite 参数只核对套件身份', () => {
  const config = JSON.parse(readFileSync(new URL('../../openfsn.package.json', import.meta.url), 'utf8'));
  config.extensions['openfsn.ofsl'].options.packages = {
    'support:runtime': { version: '3.0.0' },
    'unit:crypto': { version: '4.0.0' },
    'unit:filesystem': { version: '5.0.0' },
    'unit:logger': { version: '6.0.0' },
    'composition:ofstd': { version: '7.0.0' },
  };
  const packagePlan = loadOfslPackagePlan({ config });
  const artifactRoot = resolve('temp/p42-resume-install-consumer-20261017/artifacts');
  for (const [profile, packageName, version] of [
    ['crypto', 'ofsl-crypto', '4.0.0'], ['filesystem', 'ofsl-filesystem', '5.0.0'],
    ['logger', 'ofsl-logger', '6.0.0'], ['ofstd', 'ofstd', '7.0.0'],
  ]) {
    const artifacts = buildIndependentInstallArtifacts(profile, { version: config.version, artifactRoot, packagePlan });
    assert.deepEqual(artifacts, {
      '@openfsn/ofsl-runtime': resolve(artifactRoot, 'openfsn-ofsl-runtime-3.0.0.tgz'),
      [`@openfsn/${packageName}`]: resolve(artifactRoot, `openfsn-${packageName}-${version}.tgz`),
    });
  }
  assert.throws(() => buildIndependentInstallArtifacts('crypto', {
    version: '99.0.0', artifactRoot, packagePlan,
  }), /套件版本/);
});

test('四 profile 输出读回拒绝仅 marker、缺失与错误语义值', () => {
  for (const profile of ['crypto', 'filesystem', 'logger', 'ofstd']) {
    const marker = `${profile.toUpperCase()}_ACTIVE_INSTALL_SMOKE passed\n`;
    assert.throws(() => smokeModel.assertIndependentInstallSmokeOutput(profile, { stdout: marker, stderr: '' }), /观察|报告/);
    assert.throws(() => smokeModel.assertIndependentInstallSmokeOutput(profile, {
      stdout: `INDEPENDENT_INSTALL_OBSERVATION ${JSON.stringify({ profile, values: {} })}\n${marker}`, stderr: '',
    }), /观察|报告/);
  }
});

test('crypto/ofstd 报告读回实际脚本返回值，拒绝错误摘要与非法随机字节', async () => {
  // 夹具验证观察协议及脚本断言，真实安装包验收由 artifact:install-smoke 执行。
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  for (const profile of ['crypto', 'ofstd']) {
    const outputs = [];
    const wasm = { mem: { releaseAll() {} }, async createContext() { return { wasm, async destroy() {} }; } };
    const source = buildIndependentInstallSmoke(profile).replace(/^import .*;$/gm, '')
      .replace(/import\.meta\.resolve\('[^']+'\)/g, "'file:///installed/index.js'");
    const execute = new AsyncFunction('assert', 'loadOfslWasm', 'SHA256', 'configureOfslRuntime',
      'SecureRandom', 'createFoundationModule', 'console', source);
    await execute(assert, async () => wasm, { async digest(_context, bytes) {
      return new Uint8Array(createHash('sha256').update(bytes).digest());
    } }, () => {}, { async fill(bytes) { bytes.set([1, 2, 3]); } }, () => {},
    { log(message) { outputs.push(message); } });
    const stdout = `${outputs.join('\n')}\n`;
    const observation = smokeModel.assertIndependentInstallSmokeOutput(profile, { stdout, stderr: '', status: 0 });
    const invalidValues = profile === 'crypto' ? [
      { ...observation.values, emptySha256: '0'.repeat(64) },
      { ...observation.values, abcSha256: observation.values.emptySha256 },
    ] : [
      { randomBytes: Array(16).fill(0) }, { randomBytes: [1] },
      { randomBytes: [256, ...Array(15).fill(0)] }, { randomBytes: [0.5, ...Array(15).fill(0)] },
    ];
    for (const values of invalidValues) assert.throws(() => smokeModel.assertIndependentInstallSmokeOutput(profile, {
      stdout: `INDEPENDENT_INSTALL_OBSERVATION ${JSON.stringify({ profile, values })}\n${profile.toUpperCase()}_ACTIVE_INSTALL_SMOKE passed\n`,
      stderr: '',
    }), /观察报告/);
  }
});

test('独立安装 smoke 使用 V2 owner 公开面，不回退已退休模块 facade', () => {
  const crypto = buildIndependentInstallSmoke('crypto');
  assert.match(crypto, /import \{ SHA256 \} from '@openfsn\/ofsl-crypto'/);
  assert.match(crypto, /import \{ loadOfslWasm \} from '@openfsn\/ofsl-runtime'/);
  assert.match(crypto, /new URL\('crypto\.wasm\.js', import\.meta\.resolve\('@openfsn\/ofsl-crypto'\)\)/);
  assert.match(crypto, /await wasm\.createContext\(\['crypto\.sha256'\]\)/);
  assert.match(crypto, /assert\.equal\(context\.wasm, wasm/);
  assert.match(crypto, /SHA256\.digest\(context, new Uint8Array\(\)\)/);
  assert.match(crypto, /SHA256\.digest\(context, new TextEncoder\(\)\.encode\('abc'\)\)/);
  assert.match(crypto, /e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855/);
  assert.match(crypto, /ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad/);
  assert.match(crypto, /await context\.destroy\(\)/);
  assert.match(crypto, /wasm\.mem\.releaseAll\(\)/);
  assert.doesNotMatch(crypto, /SHA256\.sha256/);
  assert.doesNotMatch(crypto, /\bCrypto\b|\.create\s*\(/);

  const filesystem = buildIndependentInstallSmoke('filesystem');
  assert.match(filesystem, /import \{ Directory, File, Metadata, Path \} from '@openfsn\/ofsl-filesystem'/);
  assert.match(filesystem, /import \{ resolveWasmAsset \} from '@openfsn\/ofsl-filesystem\/assets'/);
  assert.match(filesystem, /const asset = resolveWasmAsset\('filesystem'\)/);
  assert.match(filesystem, /loadOfslWasm\('filesystem', \{ defaultModuleUrl: asset\.moduleUrl \}\)/);
  assert.doesNotMatch(filesystem, /new URL\('filesystem\.wasm\.js'/);
  assert.doesNotMatch(filesystem, /typeof Directory\.list/);
  assert.doesNotMatch(filesystem, /\bFilesystem\b|\.create\s*\(/);

  const logger = buildIndependentInstallSmoke('logger');
  assert.match(logger, /import \{ LoggerSession \} from '@openfsn\/ofsl-logger'/);
  assert.match(logger, /LoggerSession\.create\(/);
  assert.doesNotMatch(logger, /Logger\.write/);
});

test('OFSTD 独立安装 smoke 通过生成的 SecureRandom 执行实际 WASM 调用', () => {
  const source = buildIndependentInstallSmoke('ofstd');
  assert.match(source, /import \{ SecureRandom \} from '@openfsn\/ofstd'/);
  assert.match(source, /moduleFactories: \{ foundation: createFoundationModule \}/);
  assert.match(source, /await SecureRandom\.fill\(output\)/);
  assert.doesNotMatch(source, /new Foundation\(|\.abiVersion\(/);
});

test('独立安装 smoke 拒绝未知 profile', () => {
  assert.throws(() => buildIndependentInstallSmoke('unknown'), /不支持的独立安装 smoke profile/);
});

// 夹具只验证 smoke 脚本实际执行的断言和清理分支，不代表 installed SDK/WASM 验收。
async function executeSmoke(name, fault) {
  const events = [];
  const outputs = [];
  const contexts = [];
  const expectedErrors = {
    read: new Error('读取失败'), write: new Error('写入失败'), close: new Error('句柄清理失败'),
    destroy: new Error('上下文清理失败'), release: new Error('内存清理失败'), create: new Error('创建失败'),
  };
  const payload = new TextEncoder().encode('独立包语义');
  const uri = 'datafile://app/private/installed.txt';
  let present = false;
  let closed = false;
  class OFSLError extends Error {
    constructor(module, code, errorName) {
      super(errorName);
      Object.assign(this, { module, code, name: errorName });
    }
  }
  const error = (code) => new OFSLError(name, code,
    code === -9 ? 'OFSN_ERR_PERMISSION_DENIED' : code === -4 ? 'OFSN_ERR_NOT_INITIALIZED' : 'OFSN_ERR_INVALID_ARG');
  const wasm = {
    async createContext(scopes) {
      assert(Array.isArray(scopes));
      events.push(['context', scopes]);
      if (fault === 'context-create' && contexts.length === 1) throw expectedErrors.create;
      const index = contexts.length;
      const context = { scopes, wasm, async destroy() {
        events.push(['destroy', index]);
        if (['destroy', 'handle-cleanup', 'logger-cleanup'].includes(fault) && index === contexts.length - 1) {
          throw expectedErrors.destroy;
        }
      } };
      contexts.push(context);
      return context;
    },
    mem: { releaseAll() {
      events.push(['release']);
      if (['handle-cleanup', 'logger-cleanup'].includes(fault)) throw expectedErrors.release;
    } },
    async callNoHandle(symbol, [bytes], resultKind) {
      events.push(['core', symbol]);
      assert.equal(symbol, 'ofsn_logger_session_create');
      assert.deepEqual(resultKind, { kind: 'resource' });
      assert.equal(JSON.parse(new TextDecoder().decode(bytes)).minLevel, 4);
      if (fault !== 'core-invalid') throw error(-2);
    },
  };
  const File = {
    async writeAll(context, request) {
      events.push(['write', context === contexts[0]]);
      assert.equal(request.uri, uri);
      if (context !== contexts[0]) {
        if (fault !== 'permission') throw error(-9);
        return new Uint8Array();
      }
      assert.deepEqual(request.content, payload);
      present = true;
      return fault === 'write-result-type' ? [] : new Uint8Array();
    },
    async readAll(context, request) {
      events.push(['readAll', context === contexts[0]]);
      assert.deepEqual(request, { uri, options: { encoding: 'utf8' } });
      if (context !== contexts[0]) throw error(-9);
      return fault === 'read-content' ? new Uint8Array([0]) : fault === 'read-result-type' ? Array.from(payload) : payload;
    },
    async open(context, request) {
      events.push(['open']);
      assert.equal(context, contexts[0]);
      assert.equal(request.uri, uri);
      return { handle: 1 };
    },
    async read(context, handle, length) {
      events.push(['read', length]);
      assert.equal(context, contexts[0]);
      assert.equal(handle.handle, 1);
      if (fault === 'handle-cleanup') throw expectedErrors.read;
      if (closed && fault !== 'closed-read') throw error(-4);
      return payload.slice(0, Number(length));
    },
    async close() {
      events.push(['close']);
      if (fault === 'handle-cleanup') throw expectedErrors.close;
      if (closed) throw error(-4);
      closed = true;
    },
  };
  const Directory = { async list(context, request) {
    events.push(['list']);
    assert.equal(context, contexts[0]);
    assert.equal(request.uri, 'datafile://app/private');
    return [{ uri, name: 'installed.txt', kind: 'file' }];
  } };
  const Metadata = {
    async exists() { events.push(['exists', present]); return present; },
    async stat() { events.push(['stat']); return { size: fault === 'stat-result-type' ? String(payload.length) : BigInt(payload.length) }; },
  };
  const Path = { async remove() { events.push(['remove']); present = false; } };
  const LoggerSession = {
    async create(options) {
      events.push(['create-session', options]);
      return {
        async emit(context, record) {
          events.push(['write-log', context === contexts[0], record]);
          if (fault === 'logger-cleanup') throw expectedErrors.write;
          if (context !== contexts[0]) throw error(-9);
          if (record.level === 4 && fault !== 'sdk-invalid') throw new RangeError('非法级别');
          return fault === 'log-return' ? true : undefined;
        },
        async dispose() {
          events.push(['dispose-session']);
        },
      };
    },
  };
  const wasmAssetUnits = [];
  const wasmAssetLocations = [];
  const loadOfslWasmCalls = [];
  const resolveWasmAsset = (unit) => {
    wasmAssetUnits.push(unit);
    const asset = { moduleUrl: new URL('file:///installed/wasm/filesystem.wasm.js'),
      wasmUrl: new URL('file:///installed/wasm/filesystem.wasm'), assetIdentity: { unit } };
    wasmAssetLocations.push(asset);
    return asset;
  };
  const loadOfslWasm = async (moduleName, options) => {
    loadOfslWasmCalls.push({ moduleName, options });
    return wasm;
  };
  const source = buildIndependentInstallSmoke(name)
    .replace(/^import .*;$/gm, '')
    .replace(/import\.meta\.resolve\('[^']+'\)/g, "'file:///installed/index.js'");
  const run = new (Object.getPrototypeOf(async function () {}).constructor)(
    'assert', 'loadOfslWasm', 'resolveWasmAsset', 'OFSLError', 'Directory', 'File', 'Metadata', 'Path', 'LoggerSession', 'console', source);
  let failure;
  try {
    await run(assert, loadOfslWasm, resolveWasmAsset, OFSLError, Directory, File, Metadata, Path, LoggerSession,
      { log: (message) => {
        outputs.push(message);
        if (!message.startsWith('INDEPENDENT_INSTALL_OBSERVATION ')) events.push(['success', message]);
      } });
  } catch (caught) { failure = caught; }
  return { events, contexts, failure, expectedErrors, wasmAssetUnits, wasmAssetLocations, loadOfslWasmCalls,
    stdout: outputs.length ? `${outputs.join('\n')}\n` : '' };
}

test('filesystem smoke 执行内容、权限、句柄与删除断言', async () => {
  const { events, contexts, failure, wasmAssetUnits, wasmAssetLocations, loadOfslWasmCalls } = await executeSmoke('filesystem');
  assert.ifError(failure);
  assert.deepEqual(wasmAssetUnits, ['filesystem']);
  assert.deepEqual(loadOfslWasmCalls, [{
    moduleName: 'filesystem',
    options: { defaultModuleUrl: wasmAssetLocations[0].moduleUrl },
  }]);
  assert.equal(contexts.length, 3);
  assert.deepEqual(contexts[0].scopes, [
    'filesystem.grant_valid', 'filesystem.read', 'filesystem.write', 'filesystem.close',
    'filesystem.stat', 'filesystem.list', 'filesystem.delete', 'filesystem.scheme.datafile',
    'filesystem.grant.datafile.read:datafile://app/private',
    'filesystem.grant.datafile.write:datafile://app/private',
  ]);
  assert.deepEqual(contexts[1].scopes, []);
  assert.deepEqual(contexts[2].scopes, ['filesystem.grant_valid', 'filesystem.read', 'filesystem.scheme.datafile']);
  assert.deepEqual(events.filter(([event]) => ['write', 'readAll', 'read', 'close', 'exists'].includes(event)), [
    ['exists', false], ['write', true], ['readAll', true], ['write', false],
    ['readAll', false], ['readAll', true], ['read', 3n], ['close'], ['read', 1n], ['close'], ['exists', false],
  ]);
  for (const event of ['list', 'stat', 'open', 'remove']) assert(events.some(([name]) => name === event));
  assert.deepEqual(events.slice(-5), [['destroy', 2], ['destroy', 1], ['destroy', 0], ['release'],
    ['success', 'FILESYSTEM_ACTIVE_INSTALL_SMOKE passed']]);
});

test('filesystem smoke 拒绝错误内容、越权成功及关闭后可读', async () => {
  for (const fault of ['read-content', 'permission', 'closed-read', 'write-result-type', 'read-result-type', 'stat-result-type']) {
    const { events, failure } = await executeSmoke('filesystem', fault);
    assert(failure instanceof assert.AssertionError, fault);
    assert.deepEqual(events.slice(-4), [['destroy', 2], ['destroy', 1], ['destroy', 0], ['release']]);
    assert(!events.some(([event]) => event === 'success'));
  }
});

test('logger smoke 执行合法级别、中文结构上下文与两层拒绝', async () => {
  const { events, contexts, failure } = await executeSmoke('logger');
  assert.ifError(failure);
  assert.deepEqual(contexts.map(({ scopes }) => scopes), [['logger.write'], []]);
  const writes = events.filter(([event]) => event === 'write-log');
  assert.deepEqual(writes.slice(0, 4).map(([, , record]) => record.level), [0, 1, 2, 3]);
  for (const [, , record] of writes.slice(0, 4)) {
    assert.equal(record.message, '普通独立安装日志');
    assert.deepEqual(record.context, { trace: 'installed' });
  }
  assert.equal(writes[4][2].context, null);
  assert.equal(writes[5][1], false);
  assert.equal(writes[6][2].level, 4);
  assert(events.some(([event]) => event === 'core'));
  assert.deepEqual(events.slice(-5), [['dispose-session'], ['destroy', 1], ['destroy', 0], ['release'],
    ['success', 'LOGGER_ACTIVE_INSTALL_SMOKE passed']]);
});

test('logger smoke 区分返回值、SDK enum 与 Core 非法级别失败', async () => {
  for (const fault of ['log-return', 'sdk-invalid', 'core-invalid']) {
    const { events, failure } = await executeSmoke('logger', fault);
    assert(failure instanceof assert.AssertionError, fault);
    assert.deepEqual(events.slice(-4), [['dispose-session'], ['destroy', 1], ['destroy', 0], ['release']]);
    assert(!events.some(([event]) => event === 'success'));
  }
});

test('smoke 清理单项失败或 context 创建失败仍释放其他资源', async () => {
  for (const name of ['filesystem', 'logger']) {
    const cleanup = await executeSmoke(name, 'destroy');
    assert(cleanup.failure instanceof AggregateError);
    assert.deepEqual(cleanup.events.filter(([event]) => event === 'destroy').map(([, index]) => index),
      name === 'filesystem' ? [2, 1, 0] : [1, 0]);
    assert.deepEqual(cleanup.events.at(-1), ['release']);
    const creation = await executeSmoke(name, 'context-create');
    assert.match(creation.failure?.message ?? '', /创建失败/);
    assert.equal(creation.failure, creation.expectedErrors.create);
    assert.equal(creation.failure.stack, creation.expectedErrors.create.stack);
    assert.deepEqual(creation.events.slice(-2), [['destroy', 0], ['release']]);
  }
  const handleCleanup = await executeSmoke('filesystem', 'handle-cleanup');
  assert(handleCleanup.failure instanceof AggregateError);
  assert.deepEqual(handleCleanup.failure.errors, [
    handleCleanup.expectedErrors.read, handleCleanup.expectedErrors.close,
    handleCleanup.expectedErrors.destroy, handleCleanup.expectedErrors.release,
  ]);
  assert.equal(handleCleanup.failure.cause, handleCleanup.expectedErrors.read);
  assert.deepEqual(handleCleanup.events.slice(-5), [
    ['close'], ['destroy', 2], ['destroy', 1], ['destroy', 0], ['release'],
  ]);
  const loggerCleanup = await executeSmoke('logger', 'logger-cleanup');
  assert(loggerCleanup.failure instanceof AggregateError);
  assert.deepEqual(loggerCleanup.failure.errors, [
    loggerCleanup.expectedErrors.write, loggerCleanup.expectedErrors.destroy, loggerCleanup.expectedErrors.release,
  ]);
  assert.equal(loggerCleanup.failure.cause, loggerCleanup.expectedErrors.write);
  assert.deepEqual(loggerCleanup.events.slice(-4), [['dispose-session'], ['destroy', 1], ['destroy', 0], ['release']]);
});

test('filesystem/logger 控制报告来自实际调用，严格读回拒绝缺项、错误值与默认输出', async () => {
  const check = smokeModel.assertIndependentInstallSmokeOutput;
  assert.equal(typeof check, 'function');
  for (const profile of ['filesystem', 'logger']) {
    const { failure, stdout } = await executeSmoke(profile);
    assert.ifError(failure);
    const parsed = check(profile, { stdout, stderr: '', status: 0 });
    for (const newline of ['\n', '\r\n']) {
      assert.doesNotThrow(() => check(profile, { stdout: stdout.replaceAll('\n', newline), stderr: '' }));
    }
    for (const output of [
      { stdout: `普通独立安装日志\n${stdout}`, stderr: '' },
      { stdout, stderr: '默认错误输出\n' }, { stdout: '', stderr: '' },
      { stdout: stdout.trimEnd(), stderr: '' }, { stdout: `${stdout}\n`, stderr: '' },
      { stdout, stderr: '', status: 1 },
    ]) assert.throws(() => check(profile, output), new RegExp(profile));
    for (const key of Object.keys(parsed.values)) {
      const missing = structuredClone(parsed);
      delete missing.values[key];
      const wrong = structuredClone(parsed);
      wrong.values[key] = null;
      for (const observation of [missing, wrong]) assert.throws(() => check(profile, {
        stdout: `INDEPENDENT_INSTALL_OBSERVATION ${JSON.stringify(observation)}\n${profile.toUpperCase()}_ACTIVE_INSTALL_SMOKE passed\n`,
        stderr: '',
      }), /观察报告/);
    }
  }
});

test('安装消费者读取实际 tgz metadata 并拒绝伪装文件名、版本和依赖范围', (t) => {
  const root = resolve(import.meta.dirname, '../..');
  const task = resolve(root, 'temp/p42-resume-install-consumer-20261017');
  mkdirSync(task, { recursive: true });
  if (!lstatSync(task).isDirectory() || lstatSync(task).isSymbolicLink() || realpathSync(task) !== task) {
    throw new Error('安装消费者测试目录不允许链接');
  }
  const directory = mkdtempSync(resolve(task, 'metadata-'));
  t.after(() => {
    assert.equal(realpathSync(directory), directory);
    rmSync(directory, { recursive: true });
  });
  mkdirSync(resolve(directory, 'package'));
  const plan = loadOfslPackagePlan({ rootDir: root });
  const descriptor = findOfslPackage(plan, '@openfsn/ofsl-runtime');
  const archive = resolve(directory, npmArtifactFileName(descriptor.name, descriptor.version));
  const pack = (manifest) => {
    writeFileSync(resolve(directory, 'package/package.json'), `${JSON.stringify(manifest)}\n`);
    const result = spawnSync('tar', ['-czf', archive, '-C', directory, 'package/package.json'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return readNpmPackageMetadata(archive).manifest;
  };
  const correct = { name: descriptor.name, version: descriptor.version, dependencies: ofslNpmDependencies(plan, descriptor) };
  assert.doesNotThrow(() => assertIndependentInstallManifest(pack(correct), plan, descriptor.name));
  for (const [field, value] of [['name', '@openfsn/wrong'], ['version', '99.0.0'],
    ['dependencies', { '@openfsn/ofsl-filesystem': '^99.0.0' }]]) {
    assert.throws(() => assertIndependentInstallManifest(pack({ ...correct, [field]: value }), plan, descriptor.name), new RegExp(field === 'dependencies' ? 'ranges' : field));
  }
  pack({ ...correct, version: '99.0.0' });
  const result = spawnSync(process.execPath, [resolve(root, 'tests/build/check-independent-install.mjs'),
    '--version', plan.suiteVersion, '--module', 'crypto', '--artifact-root', directory], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /包内 version 与包计划不符/);
  assert.doesNotMatch(result.stderr, /归档缺失|严格 offline 命令失败/);
});
