import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import { runCommandResult } from '../framework/run-command.mjs';
import { createOfslOutputLayoutEnvironment, resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { findCompiler } from './deferredCallbackFixtures.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const evidenceRoot = resolve(repoRoot, 'temp', 'p48-route-native-20261021');
const registry = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));

mkdirSync(evidenceRoot, { recursive: true });
const readme = resolve(evidenceRoot, 'README.md');
if (!existsSync(readme)) writeFileSync(readme,
  '# C++ SDK 错误四字段回归证据\n\n仅本测试创建；每轮保存命令、PID、退出码及原始输出。临时生成/编译夹具由测试结束时清理，raw 供批次复核。\n', 'utf8');

test('v2 C++ SDK 的独立 owner、聚合入口及 include 顺序保持原错误与只读 route 合同',
  { timeout: process.platform === 'linux' ? 240_000 : 120_000 }, async (t) => {
    const runRoot = mkRepoTempDir(repoRoot, ['p48-route-native-20261021'], 'run');
    const fixtureRoot = resolve(runRoot, 'fixture');
    const rawRoot = resolve(runRoot, 'raw');
    mkdirSync(fixtureRoot, { recursive: true });
    mkdirSync(rawRoot, { recursive: true });
    writeFileSync(resolve(runRoot, 'README.md'),
      '# 本轮错误合同验证\n\nraw 保留原始进程证据；fixture 仅包含本轮生成物与编译输入，完成后清理。\n', 'utf8');
    t.after(() => cleanupRepoTempDir(repoRoot, fixtureRoot));
    const compiler = process.env.OFSL_LLVM_BIN
      ? { command: resolve(process.env.OFSL_LLVM_BIN, process.platform === 'win32' ? 'clang++.exe' : 'clang++'), kind: 'clang++' }
      : findCompiler();
    assert.ok(compiler, 'C++ 错误合同验证需要真实编译器');
    const compilerEnvironment = compiler.kind === 'cl' && compiler.batchPath
      ? captureVcvarsEnvironment({
        vcvars: compiler.batchPath, cwd: repoRoot, env: process.env, temporaryDirectory: fixtureRoot,
      })
      : process.env;
    const runSelectedCompiler = (args) => runCommandResult(compiler.command, args, {
      cwd: repoRoot, env: compilerEnvironment,
    });
    const versionArgs = compiler.kind === 'cl' ? ['/nologo'] : ['--version'];
    const version = runSelectedCompiler(versionArgs);
    record(rawRoot, 'compiler-version', compiler.command, versionArgs, version);
    assert.ok(version.status === 0 || (compiler.kind === 'cl' && version.status === 2), outputOf(version));
    for (const moduleName of ['logger', 'crypto_primitives', 'network_capability', 'network_server']) {
      const compileRoot = resolve(fixtureRoot, moduleName, 'compile');
      const generateRoot = resolve(fixtureRoot, moduleName, 'generate');
      const compile = command(rawRoot, `${moduleName}-dsl`, process.execPath, [
        resolve(repoRoot, 'scripts/compiler/compile-dsl.mjs'),
        resolve(repoRoot, `ofsl/dsl/modules/${moduleName}/${moduleName}.ofsl.ts`),
        '--profile', 'v2', '--out-dir', compileRoot,
      ]);
      assert.equal(compile.status, 0, outputOf(compile));
      const idlPath = resolve(compileRoot, `ofsl/idl/${moduleName}/${moduleName}.json`);
      const generateLayout = resolveOfslOutputLayout({
        sourceRoot: repoRoot, outputBaseRoot: generateRoot, mode: 'development',
      });
      const generate = command(rawRoot, `${moduleName}-generator`, process.execPath, [
        resolve(repoRoot, 'scripts/generator/generate-from-idl.mjs'),
        idlPath, '--module', moduleName, '--out-dir', generateRoot,
      ], createOfslOutputLayoutEnvironment(generateLayout));
      assert.equal(generate.status, 0, outputOf(generate));
      const sdkRoot = resolve(generateLayout.paths.generated, 'cpp_sdk', moduleName);
      const surface = registry.modules[moduleName].sdkSurface;
      if (moduleName === 'network_capability') continue;
      const owner = moduleName === 'logger' ? 'owners/LoggerSession.hpp'
        : moduleName === 'network_server' ? 'owners/Server.hpp' : 'owners/crypto/hash/SHA256.hpp';
      assert.equal(existsSync(resolve(sdkRoot, owner)), true, '必须使用实际 Generator owner 产物');
      const failures = [];
      const context = buildEmitContext({
        idl: JSON.parse(readFileSync(idlPath, 'utf8')),
        requestedModuleName: moduleName, sdkSurface: surface,
        sdkTargetIds: registry.modules[moduleName].sdkTargets,
        coreBinding: registry.modules[moduleName].coreBinding,
      }, failures);
      assert.deepEqual(failures, []);
      assert.equal(existsSync(resolve(sdkRoot, `${surface}.cpp`)), false, 'v3 Header-Only 不得生成 sdk.cpp');
      assert.equal(existsSync(resolve(sdkRoot, `${surface}.sources.json`)), false, 'v3 Header-Only 不得生成 .sources.json');
      for (const [label, headers] of [
        ['owner', [owner]],
        ['aggregate', [`${surface}.hpp`]],
        ['owner-first', [owner, `${surface}.hpp`]],
        ['aggregate-first', [`${surface}.hpp`, owner]],
      ]) {
        await t.test(`${moduleName} ${label}`, () => {
          const source = resolve(fixtureRoot, `${moduleName}-${label}.cpp`);
          const executable = resolve(fixtureRoot, `${moduleName}-${label}${process.platform === 'win32' ? '.exe' : ''}`);
          writeFileSync(source, fixtureSource(moduleName, headers), 'utf8');
          const capabilityRoot = resolve(fixtureRoot, 'network_capability', 'generate');
          const capabilityLayout = resolveOfslOutputLayout({
            sourceRoot: repoRoot, outputBaseRoot: capabilityRoot, mode: 'development',
          });
          const includes = [sdkRoot, resolve(generateRoot, 'cpp/c_api'), resolve(repoRoot, 'cpp/runtime'),
            resolve(capabilityLayout.paths.generated, 'cpp_sdk/network_capability'),
            resolve(capabilityRoot, 'cpp/c_api')];
          const compileArgs = compiler.kind === 'cl'
            ? ['/nologo', '/std:c++20', '/utf-8', '/EHs-c-', '/D_HAS_EXCEPTIONS=0',
              ...includes.map((path) => `/I${path}`), source, `/Fe:${executable}`, `/Fo:${executable}.obj`]
            : ['-std=c++20', '-fno-exceptions', '-finput-charset=UTF-8',
              ...includes.flatMap((path) => ['-I', path]), source, '-o', executable];
          const compiled = runSelectedCompiler(compileArgs);
          record(rawRoot, `${moduleName}-${label}-compile`, compiler.command, compileArgs, compiled);
          assert.equal(compiled.status, 0, outputOf(compiled));
          const result = command(rawRoot, `${moduleName}-${label}-run`, executable, []);
          assert.equal(result.status, 0, outputOf(result));
          assert.equal(result.stdout.trim(), `${moduleName}:4`, '四个 status 向量均须保持合同');
        });
      }
    }
  });

function command(rawRoot, label, executable, args, env = process.env) {
  const result = spawnSync(executable, args, {
    cwd: repoRoot, env, encoding: 'utf8', shell: false, windowsHide: true,
    timeout: process.platform === 'linux' && label === 'crypto-generator' ? 120_000 : 60_000, maxBuffer: 4 * 1024 * 1024,
  });
  record(rawRoot, label, executable, args, result);
  return result;
}

function record(rawRoot, label, executable, args, result) {
  writeFileSync(resolve(rawRoot, `${label}.stdout.txt`), result.stdout ?? '', 'utf8');
  writeFileSync(resolve(rawRoot, `${label}.stderr.txt`), result.stderr ?? '', 'utf8');
  writeFileSync(resolve(rawRoot, `${label}.json`), `${JSON.stringify({
    executable, args, cwd: repoRoot, pid: result.pid, status: result.status,
    signal: result.signal, error: result.error?.message ?? null,
  }, null, 2)}\n`, 'utf8');
}

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function fixtureSource(moduleName, headers) {
  return `${headers.map((header) => `#include "${header}"`).join('\n')}
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <type_traits>

${moduleName === 'network_server' ? routeTypeAssertions() : ''}

extern "C" void* ofsn_alloc(uint64_t size) { return malloc(static_cast<size_t>(size ? size : 1U)); }
extern "C" void* ofsn_realloc(void* ptr, uint64_t size) { return realloc(ptr, static_cast<size_t>(size ? size : 1U)); }
extern "C" void ofsn_free(void* ptr) { free(ptr); }
${moduleName === 'network_server' ? 'extern "C" ofsn_status_t ofsn_server_listener_destroy(ofsn_server_listener_t*) { return OFSN_OK; }' : ''}
extern "C" const char* ofsn_status_name_get(ofsn_status_t code) {
  return code == OFSN_ERR_INVALID_ARG ? "C_API_INVALID_ARG" : "C_API_OTHER";
}
extern "C" const char* ofsn_status_message_get(ofsn_status_t code) {
  return code == OFSN_ERR_INVALID_ARG ? "参数错误" : "原始错误消息";
}

int main() {
  const ofsn_status_t codes[] = {
    OFSN_ERR_INVALID_ARG, -7001, 123456, INT32_MIN
  };
  for (const ofsn_status_t status : codes) {
    const auto res = ::openfsn::Result<int>::failure("${moduleName}", status);
    if (res.ok()) return 1;
    const ::openfsn::Error& error = res.error();
    if (strcmp(error.module, "${moduleName}") != 0) return 2;
    if (error.code != status || res.code() != status || res.status() != status) return 3;
    if (strcmp(error.name(), ofsn_status_name_get(status)) != 0) return 4;
    if (strcmp(error.message(), ofsn_status_message_get(status)) != 0) return 5;
    if (strcmp(res.name(), error.name()) != 0 || strcmp(res.message(), error.message()) != 0) return 6;
    const auto st = ::openfsn::Status::failure(error);
    if (st.ok() || !(st.error() == error)) return 7;
${moduleName === 'network_server' ? `    const NetworkServerListenResult enriched = NetworkServerListenResult::failure(
        error,
        NetworkServerRouteDiagnostic{NetworkServerPlacement::AUTO,
            ::openfsn::nullopt, ::openfsn::nullopt, ::openfsn::nullopt});
    if (enriched.ok()) return 8;
    if (enriched.code() != error.code || strcmp(enriched.error().module, error.module) != 0
        || strcmp(enriched.name(), error.name()) != 0 || strcmp(enriched.message(), error.message()) != 0) return 9;
    if (!enriched.route.has_value() || !enriched.route->requestedPlacement.has_value()
        || *enriched.route->requestedPlacement != NetworkServerPlacement::AUTO
        || enriched.route->actualPlacement.has_value()
        || enriched.route->provider.has_value()
        || enriched.route->endpoint.has_value()) return 10;` : ''}
  }
  printf("${moduleName}:4\\n");
  return 0;
}
`;
}

function routeTypeAssertions() {
  return `using namespace openfsn::network_server;
static_assert(std::is_same_v<decltype(NetworkServerRouteDiagnostic::requestedPlacement), ::openfsn::Optional<NetworkServerPlacement>>);
static_assert(std::is_same_v<decltype(NetworkServerRouteDiagnostic::actualPlacement), ::openfsn::Optional<NetworkServerPlacement>>);
static_assert(std::is_same_v<decltype(NetworkServerRouteDiagnostic::provider), ::openfsn::Optional<::openfsn::network_capability::NetworkProviderIdentity>>);
static_assert(std::is_same_v<decltype(NetworkServerRouteDiagnostic::endpoint), ::openfsn::Optional<::openfsn::network_capability::IPEndpoint>>);
static_assert(noexcept(NetworkServerListenResult::failure("network_server", OFSN_ERR_INVALID_ARG, NetworkServerRouteDiagnostic{})));
`;
}
