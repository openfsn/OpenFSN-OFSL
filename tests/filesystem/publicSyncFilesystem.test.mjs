// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-core
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { mkRepoTempDirIn } from '../framework/temp-root.mjs';
import { filesystemTestRoot, filesystemTestDataRoot, fixtureRunnerIdentity, inspectFixtureChildren } from './native/trustedProviderRunner.mjs';
import { runCommandResult } from '../framework/run-command.mjs';
import { withAuthorizationBrowser } from '../runtime/browserAuthorizationHostSupport.mjs';
import { createHostFixture } from '../runtime/browserAuthorizationHostPage.mjs';
import { compileTypeScriptProject, createPreferredTypeScriptEnvironment, loadManagedTypeScript } from '../../scripts/sdk/build-sdk.mjs';
import { resolveProjectNpmCacheEnvironment } from '../../scripts/sdk/sdk-packages.mjs';
import { findOfslPackage, loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { resolveNodeBundledNpmCli } from '../../scripts/lib/node-bundled-npm.mjs';

const root = resolve(import.meta.dirname, '../..');
function assertPublicFilesystemPackageIdentity(manifest, packagePlan, name) {
  const expected = findOfslPackage(packagePlan, name);
  assert.equal(manifest.name, expected.name, '包名必须绑定原包计划');
  assert.equal(manifest.version, expected.version, '包版本必须绑定原包计划');
}
test('公开Filesystem消费者按原包计划校验各包独立版本', () => {
  const plan = structuredClone(loadOfslPackagePlan({ rootDir: root }));
  const filesystem = findOfslPackage(plan, '@openfsn/ofsl-filesystem');
  const runtime = findOfslPackage(plan, '@openfsn/ofsl-runtime');
  if (filesystem.version === runtime.version) runtime.version = filesystem.version === '0.0.1' ? '0.0.2' : '0.0.1';
  assert.notEqual(filesystem.version, runtime.version, '夹具须覆盖独立版本');
  for (const item of [filesystem, runtime]) {
    assert.doesNotThrow(() => assertPublicFilesystemPackageIdentity({ name: item.name, version: item.version }, plan, item.name));
    assert.throws(() => assertPublicFilesystemPackageIdentity({ name: item.name, version: 'not-expected' }, plan, item.name));
    assert.throws(() => assertPublicFilesystemPackageIdentity({ name: 'wrong-package', version: item.version }, plan, item.name));
  }
});
test('公开C++ SDK七API经本轮物化Native库执行', { timeout: 120000 }, () => {
  assert.ok(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT, '必须显式提供本轮物化输出根');
  const output = resolve(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT);
  const sdk = resolve(output, 'sdk/modules/filesystem/modules/filesystem/cpp');
  const catalog = JSON.parse(readFileSync(resolve(sdk, 'metadata/permission-catalog/filesystem.json'), 'utf8'));
  const evidence = mkRepoTempDirIn(root, filesystemTestRoot(), 'public-native');
  const runnerIdentity = fixtureRunnerIdentity();
  assert.ok(!runnerIdentity.error, '必须确认本轮运行进程身份');
  writeFileSync(resolve(evidence, 'README.md'), '本轮公开C++ SDK经物化Native库七API真实消费；仅编译公开consumer，不链接Core/Runtime源码。\n');
  const linux = process.platform === 'linux';
  assert.ok(linux || process.platform === 'win32', '当前平台尚未准入公开 Native consumer');
  const platformDirectory = linux ? (process.arch === 'x64' ? 'linux-x64' : process.arch === 'arm64' ? 'linux-aarch64' : null) : 'windows-x64';
  assert.ok(platformDirectory, '当前 Linux CPU 尚无公开资产身份');
  const binary = linux ? 'libofsl_filesystem.so' : 'ofsl_filesystem.dll';
  copyFileSync(resolve(sdk, 'bin', platformDirectory, binary), resolve(evidence, binary));
  const libraries = linux
    ? [resolve(sdk, 'lib', platformDirectory, 'libofsl_filesystem_cpp_sdk_static.a'), resolve(evidence, binary)]
    : ['ofsl_filesystem_cpp_sdk_static.lib', 'ofsl_filesystem.lib'].map((name) => resolve(sdk, 'lib', platformDirectory, name));
  const environment = linux ? { ...process.env, LD_LIBRARY_PATH: [evidence, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') } : process.env;
  const result = runNativeFixture({ cwd: evidence, sources: [resolve(root, 'tests/filesystem/native/publicSyncFilesystem.cpp')],
    includeDirectories: [resolve(sdk, 'include')], output: resolve(evidence, 'public.exe'),
    linkLibraries: libraries, env: environment,
    runArguments: [filesystemTestDataRoot('public-native', evidence), catalog.compatibilityId], label: '公开C++ SDK七API' });
  const known = [result.compile.pid, result.run?.pid].filter(Number.isInteger);
  const { remaining, remainingCheckStatus } = inspectFixtureChildren(known);
  writeFileSync(resolve(evidence, 'result.json'), `${JSON.stringify({ output, sdk,
    runner: runnerIdentity, remainingCheckStatus, remaining, ...result }, null, 2)}\n`);
  assert.equal(result.compile.status, 0, `${result.compile.stdout}\n${result.compile.stderr}`);
  assert.equal(result.run?.status, 0, `${result.run?.stdout}\n${result.run?.stderr}`);
  assert.match(result.run.stdout, linux ? /公开C\+\+ SDK(?:七|十二)API经物化Linux共享库执行通过：XYcdef/u : /公开C\+\+ SDK(?:七|十二)API.*：XYcdef/u);
  assert.equal(remainingCheckStatus, 0); assert.deepEqual(remaining, []);
});

test('Node正式生产WASM拒绝Browser可信宿主且不伪造全局对象', { timeout: 30000 }, async () => {
  assert.ok(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT, '必须显式提供本轮物化输出根');
  const directory = resolve(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT, 'sdk/modules/filesystem/modules/filesystem/js');
  const { default: factory } = await import(pathToFileURL(resolve(directory, 'filesystem.wasm.js')).href);
  const wasm = await factory({ wasmBinary: readFileSync(resolve(directory, 'filesystem.wasm')) });
  const fixture = createHostFixture(wasm);
  assert.equal(typeof globalThis.window, 'undefined');
  const result = fixture.create(); assert.equal(result.status, -5); fixture.free();
});

test('公开TS派生JavaScript SDK七API经真实Browser WASM执行', { timeout: 600000 }, async () => {
  assert.ok(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT && process.env.OFSL_PUBLIC_RUNTIME_TGZ && process.env.OFSL_PUBLIC_FILESYSTEM_TGZ, '必须显式提供本轮物化SDK、Filesystem和Runtime包');
  const catalogRoot = resolve(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT, 'sdk/modules/filesystem/modules/filesystem/js');
  const expectedVersion = JSON.parse(readFileSync(resolve(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT, 'sdk/modules/filesystem/manifest.json'), 'utf8')).releaseVersion;
  const packagePlan = loadOfslPackagePlan({ rootDir: root });
  assert.equal(expectedVersion, packagePlan.suiteVersion, '物化SDK套件版本必须绑定原包计划');
  const evidence = mkRepoTempDirIn(root, filesystemTestRoot(), 'public-browser');
  writeFileSync(resolve(evidence, 'README.md'), '本轮公开TS派生JS SDK真实Browser消费；独立package.json/node_modules严格offline安装同轮正式tgz，无Junction，不读Core/SDK实现源码。\n');
  const packages = {
    '@openfsn/ofsl-filesystem': resolve(process.env.OFSL_PUBLIC_FILESYSTEM_TGZ),
    '@openfsn/ofsl-runtime': resolve(process.env.OFSL_PUBLIC_RUNTIME_TGZ),
  };
  const receipt = JSON.parse(readFileSync(resolve(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT, 'delivery-receipt.json'), 'utf8'));
  const consumer = JSON.parse(readFileSync(resolve(process.env.OFSL_PUBLIC_FILESYSTEM_OUTPUT, 'sdk/modules/filesystem/consumer/consumer-manifest.json'), 'utf8'));
  assert.equal(receipt.version, expectedVersion, '固定分发receipt与SDK版本一致');
  for (const [name, path] of Object.entries(packages)) {
    const declared = receipt.packages.find((pkg) => pkg.name === name);
    const projected = consumer.packages.find((pkg) => pkg.name === name);
    assert.ok(declared && projected, '同轮receipt和consumer manifest必须声明消费包');
    assertPublicFilesystemPackageIdentity(declared, packagePlan, name);
    assertPublicFilesystemPackageIdentity(projected, packagePlan, name);
    assert.equal(projected.artifact.sha256, declared.sha256, '消费清单绑定同一固定归档');
    assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), declared.sha256, '禁止混用同版不同候选归档');
  }
  writeFileSync(resolve(evidence, 'package.json'), `${JSON.stringify({ private: true, type: 'module',
    dependencies: Object.fromEntries(Object.entries(packages).map(([name, path]) => [name, `file:${path.replaceAll('\\', '/')}`])) })}\n`);
  const npmCli = resolveNodeBundledNpmCli();
  assert.ok(existsSync(npmCli), '复用当前Node随附的正式npm CLI');
  const install = runCommandResult(process.execPath, [npmCli, 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd: evidence, env: resolveProjectNpmCacheEnvironment(process.env, root), timeout: 60000, windowsHide: true });
  writeFileSync(resolve(evidence, 'install-result.json'), `${JSON.stringify(install, null, 2)}\n`);
  assert.equal(install.status, 0, `${install.stdout}\n${install.stderr}`);
  const modules = realpathSync(resolve(evidence, 'node_modules'));
  for (const name of Object.keys(packages)) {
    const path = resolve(modules, name);
    assert.equal(lstatSync(path).isSymbolicLink(), false, '安装包不得为Junction');
    assert.ok(realpathSync(path).startsWith(`${modules}${sep}`), '包只解析到本次独立安装根');
    const manifest = JSON.parse(readFileSync(resolve(path, 'package.json'), 'utf8'));
    assertPublicFilesystemPackageIdentity(manifest, packagePlan, name);
  }
  const sdk = resolve(modules, '@openfsn/ofsl-filesystem');
  const runtime = resolve(modules, '@openfsn/ofsl-runtime/dist');
  writeFileSync(resolve(evidence, 'Consumer.ts'), `import { File } from '@openfsn/ofsl-filesystem';
import { OfslWasmModule } from '@openfsn/ofsl-runtime';
export async function consume(wasm: OfslWasmModule, token: Uint8Array, owner: Uint8Array, grant: Uint8Array, generation: bigint) {
  const context = await wasm.bindVerifiedContext(token, owner, grant, generation);
  const request = { uri: 'datafile://root/typed.bin' }, data = new Uint8Array([1, 2]);
  await File.existsSync(context, owner, request);
  await File.writeSync(context, owner, request, data);
  await File.readSync(context, owner, request);
  const handle = await File.openSync(context, owner, { mode: 'w', uri: request.uri });
  await handle.writeSync(context, data, 0n, 2n, 2n, 0n);
  await handle.readSync(context, 0n, 2n, 2n, null);
  await handle.close();
  await context.destroy();
}
`);
  const tsconfigPath = resolve(evidence, 'tsconfig.json');
  writeFileSync(tsconfigPath, `${JSON.stringify({ compilerOptions: { target: 'es2022', module: 'nodenext', moduleResolution: 'nodenext',
    strict: true, noEmit: true, types: [] }, files: ['Consumer.ts'] })}\n`);
  const { toolchain } = createPreferredTypeScriptEnvironment({ root, environment: process.env });
  compileTypeScriptProject({ tsconfigPath, typescriptApi: loadManagedTypeScript(toolchain.typescriptRoot) });
  writeFileSync(resolve(evidence, 'typescript-result.json'), `${JSON.stringify({ passed: true, source: 'Consumer.ts', installedSdk: sdk, runtime, toolchain }, null, 2)}\n`);
  const catalog = JSON.parse(readFileSync(resolve(catalogRoot, 'metadata/permission-catalog/filesystem.json'), 'utf8'));
  const server = createServer((request, response) => {
    if (request.url === '/') return response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><script type="importmap">{"imports":{"@openfsn/ofsl-runtime":"/runtime/index.js"}}</script><title>公开SDK验收</title>');
    if (request.url === '/fixture.mjs') return response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(readFileSync(resolve(root, 'tests/runtime/browserAuthorizationHostPage.mjs')));
    const selected = request.url.startsWith('/sdk/') ? [sdk, request.url.slice(5)] : request.url.startsWith('/runtime/') ? [runtime, request.url.slice(9)] : null;
    if (!selected) return response.writeHead(404).end();
    const path = resolve(selected[0], selected[1]);
    if (!path.startsWith(`${selected[0]}${sep}`) || !existsSync(path)) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' }).end(readFileSync(path));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    await withAuthorizationBrowser('public-sdk', async ({ page, report, directory }) => {
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      report.publicSdk = await page.evaluate(async (compatibilityId) => {
        const { default: factory } = await import('/sdk/filesystem.wasm.js');
        const { configureOfslRuntime, loadOfslWasm, OfslContext, OfslWasmModule } = await import('@openfsn/ofsl-runtime');
        const { File } = await import('/sdk/Filesystem.js');
        const { createHostFixture } = await import('/fixture.mjs');
        const instance = await factory(); configureOfslRuntime({ moduleFactories: { filesystem: () => instance } });
        const host = createHostFixture(instance), fixture = host.create(); host.equal(fixture.status, 0, '公开SDK实例正式create');
        host.authorize(fixture, compatibilityId);
        const owner = instance.HEAPU8.slice(fixture.owner.pointer, fixture.owner.pointer + 32);
        const request = { uri: 'datafile://root/public-sdk.bin' }, data = new TextEncoder().encode('abcdef');
        host.equal(host.call('ofsn_verified_context_destroy_v1', fixture.owner.pointer, 32n, fixture.contextOutput.pointer), 0, '释放夹具raw Context');
        const wasm = await loadOfslWasm('filesystem');
        const authority = instance.HEAPU8.slice(fixture.authority.pointer, fixture.authority.pointer + 32);
        const grant = instance.HEAPU8.slice(fixture.grant.pointer, fixture.grant.pointer + 32), ownerInput = owner.slice();
        let wrongGeneration;
        try { await wasm.bindVerifiedContext(authority, ownerInput, grant, fixture.generation + 1n); } catch (error) { wrongGeneration = error.code; }
        host.equal(wrongGeneration, -9, '真实Core拒绝错generation');
        const context = await wasm.bindVerifiedContext(authority, ownerInput, grant, fixture.generation);
        host.equal(context instanceof OfslContext, true, '公开Runtime创建真实OfslContext'); ownerInput.fill(0);
        const other = new OfslWasmModule('filesystem', await factory()); let foreign = false;
        try { await other.callNoHandle('ofsn_file_sync_exists', [context]); } catch (error) { foreign = /cannot cross WASM instances/u.test(error.message); }
        host.equal(foreign, true, '真实不同WASM实例拒绝Context'); await other.teardown();
        host.equal(await File.existsSync(context, owner, request), false, '公开SDK missing=false');
        host.equal(await File.writeSync(context, owner, request, data), 6n, '公开SDK整文件count');
        host.equal(new TextDecoder().decode(await File.readSync(context, owner, request)), 'abcdef', '公开SDK整文件内容');
        host.equal(await File.existsSync(context, owner, request), true, '公开SDK exists=true');
        const errors = [];
        async function fileError(code, action) {
          try { await action(); throw new Error('预期公开SDK抛文件错误'); }
          catch (error) {
            host.equal(error.code, code, '公开SDK原样保留错误码');
            host.equal(error.module, 'filesystem_io', '公开SDK原样保留模块');
            host.equal(typeof error.name, 'string', '公开SDK提供诊断name');
            host.equal(typeof error.message, 'string', '公开SDK提供诊断message');
            if (error.name === 'UNKNOWN' || error.message.includes('datafile://') || error.message.includes('.ofsl-private-')) throw new Error('公开错误必须有静态诊断且不泄露资源');
            errors.push({ code: error.code, name: error.name });
          }
        }
        await fileError(-8033, () => File.readSync(context, owner, { uri: 'datafile://root/missing.bin' }));
        await fileError(-8033, () => File.openSync(context, owner, { uri: 'datafile://root/missing.bin', mode: 'r' }));
        await fileError(-8034, () => File.readSync(context, owner, { uri: `${request.uri}/child` }));
        host.equal(await File.existsSync(context, owner, { uri: `${request.uri}/child` }), false, '公开SDK父组件不是目录exists=false');
        const readonly = await File.openSync(context, owner, { uri: request.uri, mode: 'r' });
        await fileError(-2, () => readonly.writeSync(context, data, 0n, 1n, 1n, 0n));
        await fileError(-8102, () => readonly.writeSync(context, data, 0n, 1n, BigInt(data.byteLength), 0n));
        await readonly.close(); await readonly.close();
        await fileError(-4, () => readonly.readSync(context, 0n, 1n, 1n, null));
        const handle = await File.openSync(context, owner, { mode: 'w', uri: request.uri });
        host.equal(await handle.writeSync(context, data, 0n, 6n, 6n, 0n), 6n, '公开SDK handle写');
        host.equal(new TextDecoder().decode(await handle.readSync(context, 0n, 2n, 2n, null)), 'ab', '公开SDK cursor读');
        host.equal(await handle.writeSync(context, new TextEncoder().encode('XY'), 0n, 2n, 2n, 0n), 2n, '公开SDK绝对写');
        host.equal(new TextDecoder().decode(await handle.readSync(context, 0n, 2n, 2n, null)), 'cd', '公开SDK position不改cursor');
        await handle.close();
        const content = new TextDecoder().decode(await File.readSync(context, owner, request)); host.equal(content, 'XYcdef', '公开SDK真实最终内容');
        await Promise.all([context.destroy(), context.destroy()]); await context.destroy();
        let destroyed = false;
        try { await File.existsSync(context, owner, request); } catch (error) { destroyed = /already destroyed/u.test(error.message); }
        host.equal(destroyed, true, '公开File拒绝已销毁Context');
        host.equal(host.shutdown(fixture), 0, '公开SDK实例shutdown'); host.free();
        return { content, APIs: 7, errors, contextCarrier: '公开bindVerifiedContext返回的真实OfslContext', wrongGeneration, foreign, destroyed };
      }, catalog.compatibilityId);
      await page.screenshot({ path: resolve(directory, 'page.png') });
    });
  } finally { await new Promise((done) => server.close(done)); }
});
