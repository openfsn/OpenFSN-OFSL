import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import * as runtime from '@openfsn/ofsl-runtime';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { expandV2TsSdkOwnerPlans } from '../../scripts/generator/lib/ts-sdk-sharding.mjs';

const failures = [];
const context = buildEmitContext({ idl: JSON.parse(readFileSync(new URL('../../ofsl/idl/filesystem_io/filesystem_io.json', import.meta.url))),
  sdkSurface: 'FilesystemIo', sdkTargetIds: ['ts', 'cpp_sdk'], coreBinding: 'generated_core_anchor' }, failures);
assert.deepEqual(failures, []);
const metaContext = buildEmitContext({ idl: JSON.parse(readFileSync(new URL('../../ofsl/idl/filesystem_meta/filesystem_meta.json', import.meta.url))),
  sdkSurface: 'FilesystemMeta', sdkTargetIds: ['ts', 'cpp_sdk'], coreBinding: 'generated_core_anchor' }, failures);
assert.deepEqual(failures, []);
const fn = (name) => context.functions.find((item) => item.name === name);
const metaFn = (name) => metaContext.functions.find((item) => item.name === name);

test('database managed future 复用有界 canonical 输入和原 ABI 入场时间', () => {
  const idl = JSON.parse(readFileSync(new URL('../../ofsl/idl/database/database.json', import.meta.url)));
  const errors = [];
  const database = buildEmitContext({ idl, sdkSurface: 'Database', sdkTargetIds: [],
    coreBinding: 'generated_core_anchor' }, errors);
  assert.deepEqual(errors, []);
  const open = database.operationGlueSections.find((item) => item.name === 'open').text;
  assert.match(open, /OFSN_AUTHORIZATION_ROUTE_MANAGED_R1/);
  assert.doesNotMatch(open, /OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL/);
  assert.match(open, /ofsn_context_has_permission\(context, "database.open"/);
  assert.match(open, /JsonBudget\{1024ULL, 1024ULL/);
  assert.ok(open.indexOf('options_len > 1024ULL') < open.indexOf('decodeCanonicalJsonValue('));
  assert.match(open, /entry_time_held = entry_time/);
  assert.match(open, /options_typed_held = std::move\(options_typed\)/);
  assert.match(open, /ofsl::database::open\(entry_time, context, database_id, database_id_len, options_typed, options_len,/);
  const params = database.generatedCoreAnchorBindings.find((item) => item.name === 'open').params;
  assert.ok(params.includes('const ofsl::ofstd::CanonicalJsonValue&'));
  assert.ok(params.includes('uint64_t'));
  const find = database.operationGlueSections.find((item) => item.name === 'find').text;
  assert.match(find, /ofsn_context_has_permission\(context, "database.query"/);
  assert.match(find, /JsonBudget\{1048576ULL, 1048576ULL/);
  assert.match(find, /ofsl::database::find\(entry_time, context, repository, id_typed, id_len,/);
});

test('managed route 拒 legacy，条件按定义验证，selector与Core使用同一owned request', () => {
  const body = fn('syncOpen').cAbi.glueBody;
  assert.match(body, /OFSN_AUTHORIZATION_ROUTE_MANAGED_R1/);
  assert.match(body, /ofsn_context_verify_condition_v1\(context, "filesystem.grant_valid"/);
  assert.equal(body.match(/generatedCanonicalDecodeSyncOpenRequest\(/g).length, 1);
  assert.match(body, /request_owned.mode == "r"/);
  assert.match(body, /request_owned.mode == "w"/);
  assert.match(body, /syncOpen\(context, owner, owner_len, request_owned,/);
  assert.doesNotMatch(body, /syncOpen\([^\n]*request, request_len/);
  assert.match(fn('open').cAbi.glueBody, /OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL/);
  const params = context.generatedCoreAnchorBindings.find((item) => item.name === 'handleRead').params;
  assert.ok(params.includes('std::optional<std::uint64_t> position'));
});

test('sync-open固定companion短buffer检查位于Core之前，旧resource布局不变', () => {
  const open = fn('syncOpen').cAbi;
  assert.match(open.prototype, /uint8_t\* out_companion_buf, uint64_t out_companion_cap, uint64_t\* out_companion_len, ofsn_file_t\*\* out_handle/);
  assert.ok(open.glueBody.indexOf('out_companion_cap < 32') < open.glueBody.indexOf('ofsl::filesystem_io::syncOpen('));
  assert.match(fn('open').cAbi.prototype, /const uint8_t\* request, uint64_t request_len, ofsn_file_t\*\* out_handle/);
  assert.doesNotMatch(fn('open').cAbi.prototype, /companion|owner/);
  const exists = metaFn('syncExists').cAbi.glueBody;
  for (const status of ['route_status', 'permission_status', 'core_status']) {
    assert.ok(exists.includes(`${status} == OFSN_ERR_PERMISSION_DENIED`));
  }
});

test('新SDK保存owner/handle/companion并使用cleanup，旧close不作析构', () => {
  const resource = context.tsSdkOwnerParts.find((part) => part.owner === 'filesystem_io.FileHandle');
  const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', { ...context, tsSdkOwnerPart: resource }, failures);
  assert.deepEqual(failures, []);
  assert.match(source, /private resourceOwner\?: Uint8Array/);
  assert.match(source, /private resourceCompanion\?: Uint8Array/);
  assert.match(source, /callNoHandle\('ofsn_resource_cleanup_v1'/);
  assert.doesNotMatch(source, /dispose\(\)[\s\S]*?ofsn_file_close/);
  const create = fn('syncOpen').cAbi.sdk;
  assert.match(create.v2WasmBody, /kind: 'resource', companion: \{ name: 'companion', byteLength: 32 \}/);
  assert.match(create.cppBody, /resource_companion.data\(\), static_cast<std::uint64_t>\(32\), &companion_length, &out_handle/);
  assert.match(fn('handleRead').cAbi.sdk.cppBody, /resource_owner_\.data\(\)/);
  assert.match(fn('handleRead').cAbi.sdk.v2WasmBody, /this.resourceCompanion!/);
  const owner = context.publicOwnerModels.find((part) => part.owner === 'filesystem_io.FileHandle');
  for (const method of owner.functions) {
    assert.doesNotMatch(method.sdkSignatureModel.cppParamList, /\bowner\b|\bcompanion\b/);
  }
});

test('Native导出从两个Runtime原头机械收七个管理符号', () => {
  for (const symbol of ['ofsn_trusted_application_authority_create_v1', 'ofsn_host_authority_bind_managed_v1',
    'ofsn_resource_owner_create_managed_v1', 'ofsn_policy_publish_v1', 'ofsn_policy_query_v1',
    'ofsn_context_check_authorization_route_v1', 'ofsn_context_verify_condition_v1']) {
    assert.ok(context.nativeExportSurface.symbols.includes(symbol), symbol);
  }
});

function runtimeFixture() {
  const heap = new Uint8Array(65536);
  const view = new DataView(heap.buffer);
  const calls = [];
  const allocations = new Set();
  let next = 128;
  const instance = {
    HEAPU8: heap,
    ofsn_alloc(size) { const pointer = next; next += Number(size) + 8; allocations.add(pointer); return pointer; },
    ofsn_free(pointer) { allocations.delete(Number(pointer)); },
    ofsn_status_name_get() { return 0; },
    ofsn_status_message_get() { return 0; },
    ofsn_context_create_from_json(_data, _length, out) { view.setUint32(Number(out), 37, true); return 0; },
    ofsn_context_destroy() { return 0; },
    ofsn_file_sync_open(_context, owner, ownerLength, _request, _requestLength, companion, capacity, length, handle) {
      assert.equal(Number(ownerLength), 32);
      assert.equal(heap[Number(owner)], 3);
      assert.equal(Number(capacity), 32);
      calls.push('open');
      heap.fill(7, Number(companion), Number(companion) + 32);
      view.setBigUint64(Number(length), 32n, true);
      view.setUint32(Number(handle), 64, true);
      return 0;
    },
    ofsn_resource_cleanup_v1(owner, ownerLength, companion, companionLength) {
      assert.equal(heap[Number(owner)], 3);
      assert.equal(Number(ownerLength), 32);
      assert.equal(heap[Number(companion)], 7);
      assert.equal(Number(companionLength), 32);
      heap.fill(0, Number(companion), Number(companion) + 32);
      calls.push('cleanup');
      return 0;
    },
  };
  return { instance, calls, allocations };
}

function evaluateGeneratedOwner(part, wasm, dependencies) {
  const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', { ...context, tsSdkOwnerPart: part }, failures);
  assert.deepEqual(failures, []);
  const output = ts.transpileModule(source.replaceAll('import.meta.url', JSON.stringify(import.meta.url)), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, { exports, require: (name) => {
    if (name === '@openfsn/ofsl-runtime') return { ...runtime, loadOfslWasm: async () => wasm };
    assert.ok(dependencies.has(name), `未接线的生成模块 ${name}`);
    return dependencies.get(name);
  },
  TextEncoder, TextDecoder, Uint8Array, URL });
  return exports;
}

function loadGeneratedOwner(ownerName, wasm, dependencies = new Map()) {
  const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));
  const relativeOutputPath = 'dist/ts/filesystem_io/FilesystemIo.ts';
  const plans = expandV2TsSdkOwnerPlans([{
    templatePath: 'generator/templates/ts_sdk/sdk.ejs',
    relativeOutputPath,
    outputPath: resolve(sourceRoot, relativeOutputPath),
  }], context, sourceRoot, failures);
  assert.deepEqual(failures, []);
  const parts = plans.map((plan) => plan.templateContext?.tsSdkOwnerPart).filter(Boolean);
  const part = parts.find((item) => item.owner === ownerName);
  const canonical = parts.find((item) => item.shardMode === 'canonical');
  assert.ok(part && canonical, '正式生成计划必须包含 owner 和 canonical 类型表');
  const modules = new Map(dependencies);
  modules.set(part.canonicalJsonModuleSpecifier, evaluateGeneratedOwner(canonical, wasm, new Map()));
  return evaluateGeneratedOwner(part, wasm, modules)[part.className];
}

test('实际生成TS wrapper经原Runtime保存owner快照，跨WASM拒绝，dispose只cleanup且幂等', async () => {
  const fixture = runtimeFixture();
  const wasm = await runtime.loadOfslWasm('filesystem_io', { instance: fixture.instance, noCache: true });
  const auth = await wasm.createContext([]);
  const FileHandle = loadGeneratedOwner('filesystem_io.FileHandle', wasm);
  const File = loadGeneratedOwner('filesystem_io.File', wasm, new Map([['./FileHandle', { FileHandle }]]));
  const owner = new Uint8Array(32).fill(3);
  const resource = await File.openSync(auth, owner, { uri: 'managed://root/file', mode: 'r' });
  owner.fill(9);
  const other = await runtime.loadOfslWasm('filesystem_io', { instance: runtimeFixture().instance, noCache: true });
  assert.throws(() => resource.assertOwner(other), (error) => error.code === -4);
  await resource.dispose();
  await resource.dispose();
  assert.deepEqual(fixture.calls, ['open', 'cleanup']);
  assert.equal(fixture.allocations.size, 0);
  assert.throws(() => resource.assertLive(), (error) => error.code === -4);
  await auth.destroy();
});
