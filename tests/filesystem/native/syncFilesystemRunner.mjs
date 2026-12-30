// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { filesystemTestRoot, runTrustedProvider } from './trustedProviderRunner.mjs';
import { resolveOfslOutputLayout } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { mkRepoTempDirIn } from '../../framework/temp-root.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export function runSyncFilesystem(generatedDirectory, phase = 'sync-focused') {
  const generated = resolve(root, generatedDirectory);
  const product = resolveOfslOutputLayout({ sourceRoot: root, outputBaseRoot: generated }).paths.generated;
  const catalogPath = resolve(product, 'metadata/permission-catalog/filesystem.json');
  const ioCppDir = resolve(product, 'cpp/filesystem_io');
  const metaCppDir = resolve(product, 'cpp/filesystem_meta');
  for (const path of [
    catalogPath,
    resolve(ioCppDir, 'filesystem_io_c_api.cpp'),
    resolve(metaCppDir, 'filesystem_meta_c_api.cpp'),
    resolve(generated, 'cpp/c_api/ofsn_filesystem_io.h'),
    resolve(generated, 'cpp/c_api/ofsn_filesystem_meta.h'),
  ]) {
    if (!existsSync(path)) throw new Error(`缺少本轮正式生成输入：${path}`);
  }
  const supportParent = filesystemTestRoot();
  const support = mkRepoTempDirIn(root, supportParent, 'sync-support');
  writeFileSync(resolve(support, 'README.md'), '本轮七同步API Native focused夹具。正式生成CPP逐字节复制并保留其相对include布局；头文件仅转发唯一源码。policy wrapper只在编译期注入同份正式目录，不替代生产create或原Runtime实现。不是pack/materialize、公开消费者、真实Browser或隔离验收。\n');
  const localIoCpp = resolve(support, 'dist/cpp/filesystem_io');
  const localMetaCpp = resolve(support, 'dist/cpp/filesystem_meta');
  cpSync(ioCppDir, localIoCpp, { recursive: true });
  cpSync(metaCppDir, localMetaCpp, { recursive: true });
  for (const [directory, name] of [
    ['ofstd', 'ofstd_canonical_json.h'],
    ['filesystem_io', 'filesystem_io_core.h'],
    ['filesystem_meta', 'filesystem_meta_core.h'],
  ]) {
    const output = resolve(support, 'cpp/core', directory);
    mkdirSync(output, { recursive: true });
    writeFileSync(resolve(output, name), `#include "${resolve(root, 'cpp/core', directory, name).replaceAll('\\', '/')}"\n`);
  }
  const catalog = readFileSync(catalogPath, 'utf8');
  if (catalog.includes(')OFSLcatalog"')) throw new Error('目录与固定C++ raw string分隔符冲突');
  const include = resolve(support, 'catalog.inc');
  writeFileSync(include, `static constexpr char kOfsnCompiledPolicyCatalog[] = R"OFSLcatalog(${catalog})OFSLcatalog";\n`);
  const policy = resolve(support, 'policy.cpp');
  writeFileSync(policy, `#define OFSN_COMPILED_POLICY_CATALOG_INCLUDE "${include.replaceAll('\\', '/')}"\n#include "${resolve(root, 'cpp/runtime/ofsn_policy.cpp').replaceAll('\\', '/')}"\n`);
  // 旧Core沿用现有getenv行为；本夹具/WX只屏蔽该CRT弃用诊断，不改其逻辑或全局编译选项。
  const legacy = resolve(support, 'legacy-filesystem.cpp');
  writeFileSync(legacy, `#define _CRT_SECURE_NO_WARNINGS\n#include "${resolve(root, 'cpp/core/filesystem_io/filesystem_io_core.cpp').replaceAll('\\', '/')}"\n`);
  const directoryCore = resolve(support, 'filesystem-directory-core.cpp');
  writeFileSync(directoryCore, `#define _CRT_SECURE_NO_WARNINGS\n#include "${resolve(root, 'cpp/core/filesystem_io/filesystem_io_directory_core.cpp').replaceAll('\\', '/')}"\n`);
  const runtime = ['ofsn_runtime.cpp', 'ofsn_context.cpp', 'ofsn_authority.cpp', 'ofsn_authority_tokens.cpp',
    'ofsn_authority_operations.cpp', 'ofsn_policy_model.cpp', 'ofsn_platform_policy.cpp', 'ofsn_policy_database.cpp',
    'ofsn_debug.cpp'].map(name => resolve(root, 'cpp/runtime', name));
  const result = runTrustedProvider('native', phase, {
    omitDefaultPolicySource: true,
    fixtureSource: 'tests/filesystem/native/syncFilesystem.cpp',
    extraSources: [
      ...runtime,
      policy,
      resolve(localIoCpp, 'filesystem_io_c_api.cpp'),
      resolve(localMetaCpp, 'filesystem_meta_c_api.cpp'),
      legacy,
      directoryCore,
      'cpp/core/filesystem_io/filesystem_io_async_core.cpp',
      'cpp/core/filesystem_io/filesystem_io_advanced_core.cpp',
      'cpp/core/filesystem_io/filesystem_io_generated_core_anchor.cpp',
      'cpp/core/filesystem_io/filesystem_io_sync_core.cpp',
      'cpp/core/filesystem_meta/filesystem_meta_core.cpp',
    ],
    includeDirectories: [resolve(generated, 'cpp/c_api'), resolve(root, 'cpp/runtime'), resolve(root, 'cpp/c_api')],
    runArguments: [catalogPath],
    linkLibraries: process.platform === 'win32' ? ['crypt32.lib', 'user32.lib', 'ws2_32.lib', 'bcrypt.lib'] : [],
    compileTimeout: 180000,
  });
  return { ...result, support };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('必须显式提供本轮正式Generator输出根目录');
  const result = runSyncFilesystem(process.argv[2], process.argv[3]);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exitCode = result.compile.status === 0 ? (result.run?.status ?? 2) : 2;
  if (result.remainingCheckStatus !== 0 || result.remaining?.length !== 0) process.exitCode = 2;
}
