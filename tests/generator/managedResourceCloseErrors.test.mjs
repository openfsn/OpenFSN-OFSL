// @aiep ofsl-filesystem-public-error-contract-plan#feature/lifecycle
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { OFSLError } from '@openfsn/ofsl-runtime';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { mkRepoTempDirIn } from '../framework/temp-root.mjs';

const root = resolve(import.meta.dirname, '../..');
function contract() {
  const idl = JSON.parse(readFileSync(resolve(root, 'ofsl/idl/filesystem_io/filesystem_io.json'), 'utf8'));
  const registry = JSON.parse(readFileSync(resolve(root, 'ofsl/registry/modules.json'), 'utf8'));
  const failures = [];
  const context = buildEmitContext({ idl, requestedModuleName: 'filesystem_io',
    sdkSurface: registry.modules.filesystem_io.sdkSurface, sdkTargetIds: ['ts', 'cpp_sdk'],
    coreBinding: registry.modules.filesystem_io.coreBinding, deliveryProfile: 'module' }, failures);
  assert.deepEqual(failures, []);
  const close = context.functions.find((fn) => fn.name === 'handleClose');
  // 来自已冻结错误合同的代表项，测试不从生成方法体计算期望。
  const io = -(8000 + idl.errors.values.find((error) => error.name === 'CLOSE_IO').value);
  return { context, close, io };
}

test('生成TS按声明关闭错误进入终态，前置授权失败仍可重试', async () => {
  const { context, io } = contract();
  const failures = [];
  const source = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', { ...context,
    tsSdkOwnerPart: context.tsSdkOwnerParts.find((part) => part.owner === 'filesystem_io.FileHandle') }, failures);
  assert.deepEqual(failures, []);
  const compiled = ts.transpileModule(source.replaceAll('import.meta.url', JSON.stringify(import.meta.url)), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: () => ({ OFSLError }), TextEncoder, Uint8Array });
  for (const initial of [io, -9]) {
    let calls = 0;
    let next = initial;
    const wasm = { async callNoHandle(name) {
      calls++;
      assert.equal(name, 'ofsn_file_handle_close');
      if (next) throw new OFSLError('filesystem_io', next, '测试错误', '测试错误');
    } };
    const resource = exports.FileHandle.createFromOwner(wasm, wasm, 17, wasm, undefined,
      { owner: new Uint8Array(32), companion: new Uint8Array(32) });
    await assert.rejects(() => resource.close({}), { code: initial });
    if (initial === io) {
      await resource.close({});
      await resource.dispose();
      await assert.rejects(() => resource.readSync({}, 0n, 1n, 1n, null), { code: -4 });
      assert.equal(calls, 1, '真实close失败终态后的close/dispose/read均不下穿');
    } else {
      assert.doesNotThrow(() => resource.assertLive(), '前置失败不能误销毁句柄');
      next = 0;
      await resource.close({});
      await resource.close({});
      await resource.dispose();
      assert.equal(calls, 2, '授权恢复后可重试，成功后关闭幂等');
    }
  }
});

test('生成C++关闭原样抛出首错，声明错误永久失活且重复close不下穿', {
  timeout: 120000, skip: process.platform !== 'win32' ? '本夹具编译Windows生成方法，其他宿主另验' : false,
}, () => {
  const { close, io } = contract();
  const directory = mkRepoTempDirIn(root, 'temp/tests/filesystem', 'close-sdk');
  writeFileSync(resolve(directory, 'README.md'), '本夹具编译真实Generator生成的close方法，C ABI受控失败仅验证wrapper状态和调用次数，不冒充真实OS故障。\n');
  const body = close.cAbi.sdk.cppBody
    .replaceAll('__V2_RETURN_TYPE__', 'void').replaceAll('__V2_OWNER_CLASS__', 'FileHandle')
    .replaceAll('__V2_METHOD__', 'close').replaceAll('__V2_PARAM_LIST__', 'const ::openfsn::OfslContext& context');
  const params = close.cAbi.signature.slice(close.cAbi.signature.indexOf('(') + 1, -1).split(',');
  const unused = params.map((param) => `(void)${param.trim().match(/(\w+)$/u)[1]};`).join(' ');
  const source = `#include <ofsn_filesystem_io.h>
#include <memory>
#include <vector>
#include <stdexcept>
static int calls = 0;
static ofsn_status_t next = OFSN_OK;
extern "C" ${close.cAbi.signature} { ${unused} ++calls; return next; }
namespace openfsn {
struct OfslContext { const ofsn_context_t* nativeHandle() const noexcept { return nullptr; } };
}
struct OFSLError : std::exception { ofsn_status_t code; explicit OFSLError(ofsn_status_t value):code(value){} };
struct OwnerToken { bool live = true; };
struct FileHandle {
  ofsn_file_t* handle_ = reinterpret_cast<ofsn_file_t*>(1);
  std::shared_ptr<OwnerToken> owner_token_ = std::make_shared<OwnerToken>();
  std::vector<uint8_t> resource_owner_ = std::vector<uint8_t>(32), resource_companion_ = std::vector<uint8_t>(32);
  void bindingMarkDestroyed() noexcept { handle_ = nullptr; }
  void close(const openfsn::OfslContext& context);
};
${body}
int main() {
  openfsn::OfslContext context;
  FileHandle terminal;
  next = ${io};
  try { terminal.close(context); return 1; } catch(const OFSLError& error) { if(error.code != next) return 2; }
  if(terminal.handle_ != nullptr) return 3;
  try { terminal.close(context); } catch(...) { return 4; }
  if(calls != 1) return 5;
  FileHandle denied;
  next = OFSN_ERR_PERMISSION_DENIED;
  try { denied.close(context); return 6; } catch(const OFSLError& error) { if(error.code != next) return 7; }
  if(denied.handle_ == nullptr) return 8;
  next = OFSN_OK;
  denied.close(context);
  denied.close(context);
  return calls == 3 && denied.handle_ == nullptr ? 0 : 9;
}
`;
  const file = resolve(directory, 'close.cpp');
  writeFileSync(file, source);
  const result = runNativeFixture({ cwd: directory, sources: [file], output: resolve(directory, 'close.exe'),
    includeDirectories: [resolve(root, 'cpp/c_api'), resolve(root, 'cpp/runtime')], label: '公开生成close方法状态' });
  writeFileSync(resolve(directory, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  assert.equal(result.compile.status, 0, `${result.compile.stdout}\n${result.compile.stderr}`);
  assert.equal(result.run?.status, 0, `生成方法状态检查失败：${result.run?.status}\n${result.run?.stderr}`);
});
