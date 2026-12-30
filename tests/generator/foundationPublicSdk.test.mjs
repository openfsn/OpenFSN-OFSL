import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import ts from 'typescript';
import { configureOfslRuntime, OFSLError } from '@openfsn/ofsl-runtime';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { buildGenerationObservation } from '../../scripts/generator/lib/generation-observation.mjs';

export function foundationFixture(source = readFileSync('ofsl/dsl/modules/foundation/foundation.ofsl.ts', 'utf8')) {
  const failures = [];
  const semantic = resolveTypes(buildSemanticModel(parseSource(source, 'ofsl/dsl/modules/foundation/foundation.ofsl.ts', failures), failures), failures, 'v2');
  const ir = canonicalizeIr(emitIr(semantic, 'v2'));
  verifyIr(ir, semantic, failures, 'v2');
  const idl = emitIdl(ir, failures, 'v2');
  return { semantic, ir, idl, failures };
}

export function foundationContext() {
  const fixture = foundationFixture();
  assert.deepEqual(fixture.failures, []);
  const module = JSON.parse(readFileSync('ofsl/registry/modules.json', 'utf8')).modules.foundation;
  const context = buildEmitContext({ idl: fixture.idl, requestedModuleName: 'foundation',
    sdkSurface: module.sdkSurface, sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'test_fixture', coreBinding: module.coreBinding }, fixture.failures);
  assert.deepEqual(fixture.failures, []);
  return context;
}

test('Foundation 独立包只声明已有入口，聚合单元由组合装配添加', () => {
  const failures = [];
  const license = JSON.parse(readFileSync('openfsn.package.json', 'utf8')).license;
  const context = { ...foundationContext(), packageLicense: license, packageLicenseJson: JSON.stringify(license) };
  const rendered = renderTemplate('generator/templates/foundation/package.json.ejs', context, failures);
  assert.deepEqual(failures, []);
  const manifest = JSON.parse(rendered);
  assert.deepEqual(Object.keys(manifest.exports).sort(), ['.', './api', './package.json', './wasm']);
  assert.equal(manifest.files.includes('units/'), false);
});

test('Foundation 显式描述投影为 active TS/C++ 独立类与 named result', () => {
  const context = foundationContext();
  const failures = [];
  const plans = expandTemplates({ moduleName: 'foundation', sdkSurface: 'Foundation',
    sdkTargetIds: ['ts', 'cpp_sdk'], failures });
  for (const name of ['Version', 'Capability', 'Status']) {
    for (const extension of ['ts', 'hpp']) {
      const path = `generator/templates/foundation/${name}.${extension}.ejs`;
      assert.equal(plans.some(([templatePath]) => templatePath === path), true, `${path} 必须沿既有模板组生成`);
    }
  }
  const version = renderTemplate('generator/templates/foundation/Version.ts.ejs', context, failures);
  const capability = renderTemplate('generator/templates/foundation/Capability.hpp.ejs', context, failures);
  assert.deepEqual(failures, []);
  assert.match(version, /interface GetResult[\s\S]*outVersion: bigint/);
  assert.match(version, /static async get\(\): Promise<GetResult>/);
  for (const name of ['Version', 'Capability', 'Status', 'SecureRandom']) {
    const source = renderTemplate(`generator/templates/foundation/${name}.ts.ejs`, context, failures);
    assert.match(source, /loadOfslWasm\('foundation',\s*\{\s*defaultModuleUrl: new URL\('\.\/foundation\.wasm\.js', import\.meta\.url\)/u,
      `${name} 必须以包内 URL 提供可被部署配置覆盖的默认值`);
    assert.doesNotMatch(source, /\bmoduleUrl:\s*new URL/u);
  }
  assert.match(capability, /struct QueryResult[\s\S]*uint64_t outVersion[\s\S]*int32_t outSupported/);
  assert.match(capability, /static QueryResult query\(uint32_t capability\)/);
  const rows = buildGenerationObservation({ context, artifactPlans: [] }).rows;
  assert.equal(rows.find((row) => row.sourceDeclarationId === 'ofsn_abi_get_version').cSignature,
    'ofsn_status_t ofsn_version_get(ofsn_version_t* out_version)');
  const status = rows.find((row) => row.sourceDeclarationId === 'ofsn_status_message');
  assert.equal(status.targetDeclarationId, 'foundation.Status.message');
  assert.equal(status.cSignature, 'const char* ofsn_status_message_get(ofsn_status_t status)');
  assert.deepEqual(failures, []);
});

test('Foundation 非法 direction、非尾部 out 与不受支持的 out 类型拒绝于唯一 VerifyIR', () => {
  for (const mutate of [
    (symbol) => { symbol.params[1].direction = 'inout'; },
    (symbol) => { symbol.params[0].direction = 'out'; delete symbol.params[1].direction; },
    (symbol) => { symbol.params[1].type = 'cstring'; },
  ]) {
    const source = readFileSync('ofsl/dsl/modules/foundation/foundation.ofsl.ts', 'utf8').split('\n').map((line) => {
      if (!line.includes('"name":"ofsn_abi_get_capability_version"')) return line;
      const descriptor = JSON.parse(line.slice(line.indexOf('{')));
      mutate(descriptor);
      return ` * @ofsl.foundation.symbol ${JSON.stringify(descriptor)}`;
    }).join('\n');
    const result = foundationFixture(source);
    assert.equal(result.failures.some((failure) => failure.includes('direction') || failure.includes('out 参数')), true,
      result.failures.join(' | ') || '非法 out descriptor 被错误接受');
  }
});

test('Foundation 未登记同名模板的 owner 显式拒绝，publicMethod 与结果名机械投影', () => {
  const context = foundationContext();
  const idl = structuredClone(context.idl);
  const version = idl.contract.globalSymbols.find((symbol) => symbol.name === 'ofsn_abi_get_version');
  version.v2.publicOwner = 'foundation.ReleaseVersion';
  const failures = [];
  buildEmitContext({ idl, requestedModuleName: 'foundation', sdkSurface: 'Foundation',
    sdkTargetIds: ['ts', 'cpp_sdk'], deliveryProfile: 'test_fixture', coreBinding: context.coreBinding }, failures);
  assert.equal(failures.some((failure) => failure.includes('ReleaseVersion') && failure.includes('同名 active 模板')), true,
    failures.join(' | '));
  version.v2.publicOwner = 'foundation.Version';
  version.v2.publicMethod = 'fetch';
  const projectionFailures = [];
  const projected = buildEmitContext({ idl, requestedModuleName: 'foundation', sdkSurface: 'Foundation',
    sdkTargetIds: ['ts', 'cpp_sdk'], deliveryProfile: 'test_fixture', coreBinding: context.coreBinding }, projectionFailures);
  const source = renderTemplate('generator/templates/foundation/Version.ts.ejs', projected, projectionFailures);
  assert.deepEqual(projectionFailures, []);
  assert.match(source, /interface FetchResult/);
  assert.match(source, /static async fetch\(\): Promise<FetchResult>/);
  version.params[0].type = 'cstring';
  const carrierFailures = [];
  buildEmitContext({ idl, requestedModuleName: 'foundation', sdkSurface: 'Foundation',
    sdkTargetIds: ['ts', 'cpp_sdk'], deliveryProfile: 'test_fixture', coreBinding: context.coreBinding }, carrierFailures);
  assert.equal(carrierFailures.some((failure) => failure.includes('参数载体不受支持')), true,
    carrierFailures.join(' | '));
});

test('生成 TS 实际编译并经唯一 Runtime 验证 scalar out、静态字符串复制和错误释放', async (t) => {
  const root = resolve('temp/p42-foundation-sdk-20261014');
  mkdirSync(root, { recursive: true });
  writeFileSync(resolve(root, 'README.md'), '# Foundation SDK 聚焦验收\n\n本子任务拥有此目录；测试生成隔离门面，结束时只清理本次测试子目录。\n');
  const directory = mkdtempSync(resolve(root, 'ts-'));
  t.after(() => {
    assert.equal(relative(root, directory).startsWith('..'), false);
    rmSync(directory, { recursive: true });
  });
  const context = foundationContext();
  const failures = [];
  const files = ['Foundation', 'SecureRandom', 'Version', 'Capability', 'Status'].map((name) => {
    const path = resolve(directory, `${name}.ts`);
    writeFileSync(path, renderTemplate(`generator/templates/foundation/${name}.ts.ejs`, context, failures));
    return path;
  });
  assert.deepEqual(failures, []);
  writeFileSync(resolve(directory, 'package.json'), '{"type":"module"}\n');
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts'],
    module: ts.ModuleKind.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    declaration: true,
    types: [],
  });
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')), []);
  assert.equal(program.emit().emitSkipped, false);
  const runtimeUrl = import.meta.resolve('@openfsn/ofsl-runtime');
  for (const file of files) {
    const emittedPath = file.replace(/\.ts$/u, '.js');
    const emitted = readFileSync(emittedPath, 'utf8');
    // 纯净 .ts 源码使用无扩展名相对导入；在直调 ts.createProgram 的测试中为 Node ESM 补齐 .js 后缀。
    writeFileSync(
      emittedPath,
      emitted
        .replaceAll("'@openfsn/ofsl-runtime'", JSON.stringify(runtimeUrl))
        .replace(/from ['"]\.\/([A-Za-z0-9_]+)['"]/gu, "from './$1.js'"),
    );
  }
  const heap = new Uint8Array(4096);
  const view = new DataView(heap.buffer);
  const encoder = new TextEncoder();
  heap.set(encoder.encode('OFSN_ERR_INVALID_ARG\0'), 16);
  heap.set(encoder.encode('invalid argument\0'), 64);
  const allocations = new Set();
  let next = 128;
  let queries = 0;
  let factoryLoads = 0;
  configureOfslRuntime({ moduleFactories: { foundation: () => {
    factoryLoads += 1;
    return {
      HEAPU8: heap,
      ofsn_alloc(size) { const pointer = next; next += Number(size); allocations.add(pointer); return pointer; },
      ofsn_free(pointer) { allocations.delete(pointer); },
      ofsn_version_get(outVersion) { view.setBigUint64(outVersion, 0x2000000000000n, true); return 0; },
      ofsn_capability_query(capability, outVersion, outSupported) {
        queries += 1;
        view.setBigUint64(outVersion, 99n, true);
        view.setInt32(outSupported, capability === 1 ? 1 : 0, true);
        return capability > 12 ? -2 : 0;
      },
      ofsn_status_message_get() { return 64; },
      ofsn_status_name_get() { return 16; },
    };
  } } });
  const sdk = await import(pathToFileURL(resolve(directory, 'Foundation.js')));
  assert.deepEqual(await sdk.Version.get(), { outVersion: 0x2000000000000n });
  assert.equal(factoryLoads, 1, '生成 SDK 必须使用当前 checkout 配置的唯一 Runtime 工厂');
  assert.deepEqual(await sdk.Capability.query(1), { outVersion: 99n, outSupported: 1 });
  assert.deepEqual(await sdk.Capability.query(2), { outVersion: 99n, outSupported: 0 });
  await assert.rejects(sdk.Capability.query(99), (error) => error instanceof OFSLError && error.code === -2
    && error.module === 'foundation' && error.name === 'OFSN_ERR_INVALID_ARG' && error.message === 'invalid argument');
  assert.equal(allocations.size, 0, '成功与失败都释放 out 槽位');
  for (const value of [-1, 4294967296, 1.5, NaN, Infinity]) await assert.rejects(sdk.Capability.query(value), RangeError);
  assert.equal(queries, 3, '范围错误必须在 C ABI 前拒绝');
  const copied = await sdk.Status.message(-2);
  assert.equal(copied, 'invalid argument');
  heap[64] = 88;
  assert.equal(copied, 'invalid argument', 'SDK 返回复制字符串，不暴露静态地址');
  assert.equal(await sdk.Status.name(-2), 'OFSN_ERR_INVALID_ARG');
  for (const value of [-2147483649, 2147483648, 0.5]) await assert.rejects(sdk.Status.name(value), RangeError);
});

test('生成 C++ 头经真实编译器验证 named result 与 Foundation 四字段错误', (t) => {
  const compiler = process.env.OFSL_FOUNDATION_CXX;
  if (!compiler) { t.skip('未指定 OFSL_FOUNDATION_CXX；真实 Native 候选验收由主代理统一执行'); return; }
  const root = resolve('temp/p42-foundation-sdk-20261014');
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(resolve(root, 'cpp-'));
  t.after(() => {
    assert.equal(relative(root, directory).startsWith('..'), false);
    rmSync(directory, { recursive: true });
  });
  const context = foundationContext();
  const failures = [];
  for (const name of ['Foundation', 'SecureRandom', 'Version', 'Capability', 'Status', 'OFSLError']) {
    writeFileSync(resolve(directory, `${name}.hpp`), renderTemplate(`generator/templates/foundation/${name}.hpp.ejs`, context, failures));
  }
  assert.deepEqual(failures, []);
  const source = resolve(directory, 'consumer.cpp');
  writeFileSync(source, `#include "Foundation.hpp"
#include <cassert>
#include <type_traits>
extern "C" const char* ofsn_status_message_get(ofsn_status_t) { return "invalid argument"; }
extern "C" const char* ofsn_status_name_get(ofsn_status_t) { return "OFSN_ERR_INVALID_ARG"; }
extern "C" ofsn_status_t ofsn_version_get(ofsn_version_t* version) { *version = 99; return OFSN_OK; }
extern "C" ofsn_status_t ofsn_capability_query(ofsn_capability_t capability, ofsn_version_t* version, int32_t* supported) {
  *version = 99; *supported = 0; return capability > 12 ? OFSN_ERR_INVALID_ARG : OFSN_OK;
}
int main() {
  using namespace openfsn::foundation;
  static_assert(std::is_same_v<decltype(Version::get().outVersion), uint64_t>);
  static_assert(std::is_same_v<decltype(Capability::query(1).outSupported), int32_t>);
  assert(Version::get().outVersion == 99);
  const auto result = Capability::query(2);
  assert(result.outVersion == 99 && result.outSupported == 0);
  bool caught = false;
  try { (void)Capability::query(99); } catch (const OFSLError& error) {
    caught = true; assert(error.module == "foundation" && error.code == OFSN_ERR_INVALID_ARG);
    assert(error.name == "OFSN_ERR_INVALID_ARG" && error.message == "invalid argument");
    assert(std::string(error.what()) == error.message);
  }
  assert(caught);
  assert(Status::name(-2) == "OFSN_ERR_INVALID_ARG");
  assert(Status::message(-2) == "invalid argument");
}
`);
  const executable = resolve(directory, process.platform === 'win32' ? 'consumer.exe' : 'consumer');
  const argv = ['-std=c++20', source, '-I', resolve('cpp/runtime'), '-o', executable];
  const compiled = spawnSync(compiler, argv, { encoding: 'utf8', shell: false });
  assert.equal(compiled.status, 0, `${compiler} ${argv.join(' ')}\n${compiled.stdout}\n${compiled.stderr}`);
  const executed = spawnSync(executable, [], { encoding: 'utf8', shell: false });
  assert.equal(executed.status, 0, `${executed.stdout}\n${executed.stderr}`);
});
