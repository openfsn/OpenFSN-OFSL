import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import test from 'node:test';

import { runCommandResult } from '../framework/run-command.mjs';
import { resolveCmakeTools } from '../../scripts/cmake/resolve-cmake-tools.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { captureVcvarsEnvironment } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveNativeArtifactTarget } from '../../scripts/native/native-artifact-specs.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const mixedTempRoot = resolve(repoRoot, 'temp/uri-runtime-closure-r2-dec07/mixed-fix');
const nativeOutputTarget = resolveNativeArtifactTarget().outputTarget;

test('Native URI+crypto 真正混合 CMake 图分别生成无 UV 的 URI 闭包和含 UV 的 crypto 静态闭包', (t) => {
  mkdirSync(mixedTempRoot, { recursive: true });
  const readme = resolve(mixedTempRoot, 'README.md');
  if (!existsSync(readme)) {
    writeFileSync(readme, 'OFSL URI mixed static closure 修复的临时 CMake sourceRoot、File API 与日志；仅供当前候选验证，测试完成后检查并清理子目录。\n', 'utf8');
  }
  const source = mkdtempSync(resolve(mixedTempRoot, 'source-'));
  assert.ok(source.startsWith(`${mixedTempRoot}${sep}`), `测试 sourceRoot 必须位于授权 temp 内：${source}`);
  t.after(() => rmSync(source, { recursive: true, force: true }));
  writeFileSync(resolve(source, 'README.md'), 'URI 与 crypto 的真实 root CMake 混合图临时副本；由本测试生成并在测试结束后重建。\n', 'utf8');

  for (const path of ['CMakeLists.txt', 'package.json', 'scripts', 'cmake', 'cpp', 'ofsl/registry', 'ofsl/idl', 'ofsl/schema',
    'generator/src', 'generator/templates', 'third_party/botan', 'third_party/libuv', 'third_party/CMakeLists.txt',
    'packages/package-config/src', 'packages/package-config/package.json', 'packages/codegen-kit/src', 'packages/codegen-kit/package.json',
    'packages/ofsl-runtime/package.json', 'packages/ofsl-consumer-kit/package.json']) {
    cpSync(resolve(repoRoot, path), resolve(source, path), {
      recursive: true,
      filter: (entry) => !entry.includes(`${sep}node_modules`) && !entry.endsWith(`${sep}temp`),
    });
  }

  const configured = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  configured.extensions['openfsn.ofsl'].options.native = {
    defaultLinkage: 'shared',
    libraryGroups: [
      { id: 'uri', packages: ['unit:uri'], linkage: 'both' },
      { id: 'crypto', packages: ['unit:crypto'], linkage: 'static' },
    ],
  };
  writeFileSync(resolve(source, 'openfsn.package.json'), `${JSON.stringify(configured, null, 2)}\n`, 'utf8');

  const generated = runCommandResult(process.execPath, [resolve(source, 'scripts/generator/generate-from-idl.mjs'), '--modules', 'uri,crypto',
    '--out-dir', source, '--mode', 'development', '--output-target', nativeOutputTarget], {
    cwd: source, timeout: 60_000, maxBuffer: 1024 * 1024, windowsHide: true,
  });
  assert.equal(generated.status, 0,
    `URI+crypto 生成失败：${generated.stderr ?? ''}${generated.error ? `\n${generated.error.message}` : ''}`);

  const tools = resolveCmakeTools();
  const nativeTools = process.platform === 'win32' ? resolveNativeTools({ allowMissing: true }) : null;
  if (process.platform === 'win32' && !nativeTools?.vcvars) return t.skip('真实 Native CMake 混合配置需要现有 MSVC vcvars');
  const buildDir = resolve(source, 'temp/cmake-mixed');
  const queryDir = resolve(buildDir, '.cmake/api/v1/query');
  mkdirSync(queryDir, { recursive: true });
  writeFileSync(resolve(queryDir, 'codemodel-v2'), '', 'utf8');
  const args = [
    '-S', source, '-B', buildDir,
    '-DOFSL_MODULE=uri', '-DOFSL_MODULES=uri;crypto',
    '-DOFSL_ENABLE_BOTAN=ON',
    `-DOFSL_OUTPUT_TARGET=${nativeOutputTarget}`, '-DOFSL_OUTPUT_MODE=development',
    ...(tools.ninja ? ['-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${tools.ninja}`, '-DCMAKE_BUILD_TYPE=Release'] : []),
  ];
  const cmakeEnv = process.platform === 'win32'
    ? captureVcvarsEnvironment({ vcvars: nativeTools.vcvars, cwd: source, timeout: 180_000 })
    : process.env;
  const configuredResult = runCommandResult(tools.cmake, args, {
    cwd: source,
    env: cmakeEnv,
    timeout: process.platform === 'win32' ? 180_000 : 120_000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
  });
  const configureOutput = `${configuredResult.stdout ?? ''}\n${configuredResult.stderr ?? ''}${configuredResult.error ? `\n${configuredResult.error.message}` : ''}`;
  assert.equal(configuredResult.status, 0, `真实 URI+crypto root CMake configure 失败：${configureOutput}`);
  assert.match(configureOutput, /Generating done/u, configureOutput);

  const replyDir = resolve(buildDir, '.cmake/api/v1/reply');
  const indexName = readdirSync(replyDir).filter((name) => /^index-.*\.json$/u.test(name)).sort().at(-1);
  assert.ok(indexName, `CMake File API 未产生 index：${replyDir}`);
  const index = JSON.parse(readFileSync(resolve(replyDir, indexName), 'utf8'));
  const codemodelRef = index.reply['codemodel-v2'];
  assert.ok(codemodelRef, 'CMake File API 缺少 codemodel-v2');
  const codemodel = JSON.parse(readFileSync(resolve(replyDir, codemodelRef.jsonFile), 'utf8'));
  const targetRefs = codemodel.configurations[0].targets;
  const readTarget = (name) => {
    const ref = targetRefs.find((target) => target.name === name);
    assert.ok(ref, `真实 CMake 图缺少 target ${name}`);
    return JSON.parse(readFileSync(resolve(replyDir, ref.jsonFile), 'utf8'));
  };
  const asyncExecutor = (entry) => {
    const path = entry.path.replaceAll('\\', '/');
    return path === 'cpp/runtime/ofsn_async_executor.cpp' || path.endsWith('/cpp/runtime/ofsn_async_executor.cpp');
  };
  const uriTarget = readTarget('ofsl_uri_static');
  const cryptoTarget = readTarget('ofsl_crypto_static');
  const runtimeTarget = readTarget('ofsl_runtime');
  assert.ok(!uriTarget.sources.some(asyncExecutor), 'URI static target 不得编译异步执行器 TU');
  assert.ok(cryptoTarget.sources.some(asyncExecutor),
    `需 UV 的 crypto static target 必须编译原异步执行器 TU：${JSON.stringify(cryptoTarget.sources.map(({ path }) => path))}`);
  assert.ok(!runtimeTarget.sources.some(asyncExecutor), 'Native 公共 Runtime 不得把需 UV 的 TU 扩散到所有 static 闭包');
  const asyncSource = cryptoTarget.sources.find(asyncExecutor);
  const asyncCompileGroup = cryptoTarget.compileGroups[asyncSource.compileGroupIndex];
  assert.ok(asyncCompileGroup.defines.some(({ define }) => define === 'OFSL_RUNTIME_USE_LIBUV=1'),
    'crypto static 的原异步执行器须沿用原 libuv 宏');

  const cache = readFileSync(resolve(buildDir, 'CMakeCache.txt'), 'utf8');
  const outputMatch = cache.match(/^OFSL_NATIVE_OUTPUT_ROOT:PATH=(.+)$/mu);
  assert.ok(outputMatch, 'CMakeCache 缺少正式派生的 Native 输出根');
  const metadata = (id) => JSON.parse(readFileSync(resolve(outputMatch[1].trim(), id, `ofsl_${id}_static.link.json`), 'utf8'));
  const uriClosure = metadata('uri');
  const cryptoClosure = metadata('crypto');
  assert.equal(uriClosure.physicalRuntime?.target, 'ofsl_runtime');
  assert.equal(cryptoClosure.physicalRuntime?.target, 'ofsl_runtime');
  assert.ok(!uriClosure.archives.some(({ target }) => /^(?:uv_a|ofsl_libuv)$/u.test(target)),
    `URI static metadata 不得间接含 libuv：${JSON.stringify(uriClosure)}`);
  assert.ok(cryptoClosure.archives.some(({ target }) => target === 'uv_a'),
    `crypto static metadata 必须保留原 libuv archive：${JSON.stringify(cryptoClosure)}`);
});
