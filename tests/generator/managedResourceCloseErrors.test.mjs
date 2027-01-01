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
import { runWithVcvars } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';
import { cleanupRepoTempDir, mkRepoTempDirIn } from '../framework/temp-root.mjs';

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

test('生成C++关闭在零异常下原样返回首错，声明错误永久失活且重复close不下穿', {
  timeout: 120000,
}, () => {
  const { close, io } = contract();
  const directory = mkRepoTempDirIn(root, 'temp/tests/filesystem', 'close-sdk');
  try {
    writeFileSync(resolve(directory, 'README.md'), '本夹具以零异常模式编译真实Generator生成的close方法，C ABI受控失败仅验证wrapper状态和调用次数，不冒充真实OS故障。\n');
    const body = close.cAbi.sdk.cppBody
      .replaceAll('__V2_RESULT_RETURN_TYPE__', '::openfsn::Status')
      .replaceAll('__V2_VALUE_TYPE__', 'void')
      .replaceAll('__V2_OWNER_CLASS__', 'FileHandle')
      .replaceAll('__V2_METHOD__', 'close')
      .replaceAll('__V2_PARAM_LIST__', 'const ::openfsn::OfslContext& context');
    const params = close.cAbi.signature.slice(close.cAbi.signature.indexOf('(') + 1, -1).split(',');
    const unused = params.map((param) => `(void)${param.trim().match(/(\w+)$/u)[1]};`).join(' ');
    const source = `#include <ofsn_filesystem_io.h>
#include "ofsn_cpp_sdk_base.hpp"
#include <cstdlib>
static int calls = 0;
static ofsn_status_t next = OFSN_OK;
extern "C" {
void* ofsn_alloc(uint64_t size) { return std::malloc(size == 0U ? 1U : static_cast<size_t>(size)); }
void ofsn_free(void* ptr) { std::free(ptr); }
void* ofsn_realloc(void* ptr, uint64_t size) { return std::realloc(ptr, size == 0U ? 1U : static_cast<size_t>(size)); }
const char* ofsn_status_name_get(ofsn_status_t) { return "OFSN_ERR_STUB"; }
const char* ofsn_status_message_get(ofsn_status_t) { return "stub"; }
${close.cAbi.signature} { ${unused} ++calls; return next; }
}
static const char kOwnerTag = 0;
struct FileHandle {
  ofsn_file_t* handle_ = reinterpret_cast<ofsn_file_t*>(1);
  const void* owner_tag_ = &kOwnerTag;
  ::openfsn::Bytes resource_owner_ = ::openfsn::Bytes::fromSpan(::openfsn::ByteSpan(reinterpret_cast<const uint8_t*>("01234567890123456789012345678901"), 32U));
  uint8_t resource_companion_[32]{};
  bool has_resource_companion_ = true;
  void bindingMarkDestroyed() noexcept { handle_ = nullptr; has_resource_companion_ = false; resource_owner_.clear(); }
  ::openfsn::Status close(const ::openfsn::OfslContext& context) noexcept;
};
${body}
int main() {
  ::openfsn::OfslContext context;
  FileHandle terminal;
  next = ${io};
  {
    const auto res = terminal.close(context);
    if (res.ok()) return 1;
    if (res.error().code != next) return 2;
  }
  if (terminal.handle_ != nullptr) return 3;
  {
    const auto res = terminal.close(context);
    if (!res.ok()) return 4;
  }
  if (calls != 1) return 5;
  FileHandle denied;
  next = OFSN_ERR_PERMISSION_DENIED;
  {
    const auto res = denied.close(context);
    if (res.ok()) return 6;
    if (res.error().code != next) return 7;
  }
  if (denied.handle_ == nullptr) return 8;
  next = OFSN_OK;
  if (!denied.close(context).ok()) return 9;
  if (!denied.close(context).ok()) return 10;
  return calls == 3 && denied.handle_ == nullptr ? 0 : 11;
}
`;
    const file = resolve(directory, 'close.cpp');
    const exe = resolve(directory, process.platform === 'win32' ? 'close.exe' : 'close');
    writeFileSync(file, source);
    const includes = [resolve(root, 'cpp/c_api'), resolve(root, 'cpp/runtime')];
    const compiler = ['clang++', 'g++', 'c++'].find((cmd) => {
      const probe = runReleaseProcess(cmd, ['--version'], { windowsHide: true });
      return !probe.error && probe.status === 0;
    });
    let compile;
    if (compiler) {
      compile = runReleaseProcess(compiler, [
        '-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror',
        ...includes.flatMap((dir) => ['-I', dir]),
        file, '-o', exe,
      ], { cwd: directory, windowsHide: true, timeout: 60_000 });
    } else {
      const tools = resolveNativeTools({ allowMissing: true });
      assert.ok(tools.vcvars, '无可用 C++20 编译器');
      const quote = (value) => (/[\s&()^]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
      const args = ['/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', '/utf-8', '/W4', '/WX',
        ...includes.map((dir) => `/I${dir}`), file, `/Fe:${exe}`];
      compile = runWithVcvars({ vcvars: tools.vcvars, cwd: directory, commands: [`cl.exe ${args.map(quote).join(' ')}`],
        label: '公开生成close方法状态', timeout: 60_000, temporaryDirectory: directory });
    }
    assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
    const run = runReleaseProcess(exe, [], { cwd: directory, windowsHide: true, timeout: 30_000 });
    assert.equal(run.status, 0, `生成方法状态检查失败：${run.status}\n${run.stderr}`);
  } finally {
    cleanupRepoTempDir(root, directory);
  }
});
