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
      // 正常产品链总是分片；同一 Compiler IDL 另经既有 renderer 覆盖未分片模板分支。
      const failures = [];
      const context = buildEmitContext({
        idl: JSON.parse(readFileSync(idlPath, 'utf8')),
        requestedModuleName: moduleName, sdkSurface: surface,
        sdkTargetIds: registry.modules[moduleName].sdkTargets,
        coreBinding: registry.modules[moduleName].coreBinding,
      }, failures);
      assert.deepEqual(failures, []);
      writeFileSync(resolve(sdkRoot, 'UnshardedFixture.hpp'), renderTemplate(
        'generator/templates/cpp_sdk/sdk.hpp.ejs',
        { ...context, hasCppSdkOwnerHeaders: false }, failures,
      ), 'utf8');
      assert.deepEqual(failures, []);
      for (const [label, headers] of [
        ['owner', [owner]],
        ['aggregate', [`${surface}.hpp`]],
        ['owner-first', [owner, `${surface}.hpp`]],
        ['aggregate-first', [`${surface}.hpp`, owner]],
        ['unsharded-fixture', ['UnshardedFixture.hpp']],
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
            ? ['/nologo', '/std:c++20', '/utf-8', '/EHsc',
              ...includes.map((path) => `/I${path}`), source, `/Fe:${executable}`, `/Fo:${executable}.obj`]
            : ['-std=c++20', '-finput-charset=UTF-8',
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
#include <iostream>
#include <limits>
#include <string>
#include <type_traits>

${moduleName === 'network_server' ? routeTypeAssertions() : ''}

extern "C" const char* ofsn_status_name_get(ofsn_status_t code) {
  return code == OFSN_ERR_INVALID_ARG ? "C_API_INVALID_ARG" : "C_API_OTHER";
}
extern "C" const char* ofsn_status_message_get(ofsn_status_t code) {
  return code == OFSN_ERR_INVALID_ARG ? "参数错误" : "原始错误消息";
}

int main() {
  const ofsn_status_t codes[] = {
    OFSN_ERR_INVALID_ARG, -7001, 123456, std::numeric_limits<ofsn_status_t>::min()
  };
  for (const ofsn_status_t status : codes) {
    try {
      throw openfsn::${moduleName}::OFSLError(status);
    } catch (const openfsn::${moduleName}::OFSLError& error) {
      if (error.module != "${moduleName}") return 1;
      if (error.code != status) return 2;
      if (error.name != ofsn_status_name_get(status)) return 3;
      if (error.message != ofsn_status_message_get(status)) return 4;
      if (std::string(error.what()) != error.message) return 5;
${moduleName === 'network_server' ? '      if (error.route.has_value()) return 6;' : ''}
${moduleName === 'network_server' ? `      const OFSLError enriched(error, Route{NetworkServerPlacement::AUTO,
          std::nullopt, std::nullopt, std::nullopt});
      if (enriched.code != error.code || enriched.module != error.module
          || enriched.name != error.name || enriched.message != error.message
          || std::string(enriched.what()) != error.what()) return 7;
      if (!enriched.route || enriched.route->requestedPlacement != NetworkServerPlacement::AUTO
          || enriched.route->actualPlacement || enriched.route->provider || enriched.route->endpoint) return 8;` : ''}
    }
  }
  std::cout << "${moduleName}:4\\n";
}
`;
}

function routeTypeAssertions() {
  return `using namespace openfsn::network_server;
using Route = typename decltype(OFSLError(OFSN_ERR_INVALID_ARG).route)::value_type;
static_assert(std::is_const_v<decltype(OFSLError(OFSN_ERR_INVALID_ARG).route)>);
static_assert(std::is_same_v<decltype(Route::requestedPlacement), const std::optional<NetworkServerPlacement>>);
static_assert(std::is_same_v<decltype(Route::actualPlacement), const std::optional<NetworkServerPlacement>>);
static_assert(std::is_same_v<decltype(Route::provider), const std::optional<openfsn::network_capability::NetworkProviderIdentity>>);
static_assert(std::is_same_v<decltype(Route::endpoint), const std::optional<openfsn::network_capability::IPEndpoint>>);
static_assert(!std::is_assignable_v<decltype((std::declval<Route&>().requestedPlacement)), NetworkServerPlacement>);
`;
}
