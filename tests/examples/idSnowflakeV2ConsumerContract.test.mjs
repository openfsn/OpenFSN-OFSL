import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { locateFormalArtifacts, parseArguments } from '../../scripts/examples/run-source-free-ts-wasm-module.mjs';
import { createSourceFreeCppConfig } from '../../scripts/examples/run-source-free-cpp-module.mjs';
import { assertOwnedPath } from '../../scripts/fs/assert-owned-path.mjs';

const root = resolve(import.meta.dirname, '../..');
const cppRoot = resolve(root, 'examples/id_snowflake-v2/cpp');
const typescriptRoot = resolve(root, 'examples/id_snowflake-v2/typescript');
const cppSource = resolve(cppRoot, 'main.cpp');
const cmakeSource = resolve(cppRoot, 'CMakeLists.txt');
const tsSource = resolve(typescriptRoot, 'src/case.ts');

test('id_snowflake source-free consumer 文件存在且入口路径受控', (t) => {
  for (const path of [cppSource, cmakeSource, tsSource, resolve(typescriptRoot, 'package.json'), resolve(typescriptRoot, 'tsconfig.json')]) {
    assert.equal(existsSync(path), true, `缺少 source-free consumer 文件：${path}`);
  }
  const parsed = parseArguments([
    '--module', 'id_snowflake',
    '--package', '@openfsn/ofsl-id',
    '--release-version', '2.9.0',
    '--example-dir', 'examples/id_snowflake-v2/typescript',
  ]);
  assert.equal(parsed.caseEntry, 'src/case.ts');
  assert.equal(parsed.exampleDir, typescriptRoot);
  const tempRoot = resolve(root, 'temp');
  assertOwnedPath({ baseRoot: root, target: tempRoot, label: 'id_snowflake 测试临时目录' });
  mkdirSync(tempRoot, { recursive: true });
  const fixtureRoot = mkdtempSync(resolve(tempRoot, 'id-snowflake-source-free-'));
  let completed = false;
  t.after(() => {
    if (!completed) return;
    assertOwnedPath({ baseRoot: root, target: fixtureRoot, label: 'id_snowflake 测试夹具清理' });
    rmSync(fixtureRoot, { recursive: true, force: true });
  });
  const suiteVersion = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8')).version;
  const artifactOptions = {
    module: 'id_snowflake',
    packageName: '@openfsn/ofsl-id',
  };
  assert.throws(() => locateFormalArtifacts({
    ...artifactOptions,
    releaseVersion: suiteVersion,
    artifactDir: resolve(fixtureRoot, 'missing-artifacts'),
  }), { message: /^缺少正式 tgz，请先打包模块与 runtime：module: .*openfsn-ofsl-id-[^\\/]+\.tgz；runtime: .*openfsn-ofsl-runtime-[^\\/]+\.tgz$/u });
  assert.throws(() => locateFormalArtifacts({
    ...artifactOptions,
    releaseVersion: suiteVersion === '9.9.9' ? '9.9.8' : '9.9.9',
    artifactDir: resolve(fixtureRoot, 'missing-delivery', 'packages'),
  }), { message: '固定交付 packages 路径无效' });
  completed = true;
});

test('C++ source-free consumer 只依赖物化 SDK 且覆盖确定性状态流程', () => {
  const source = readFileSync(cppSource, 'utf8');
  const cmake = readFileSync(cmakeSource, 'utf8');
  assert.match(source, /#include "IDSnowflake\.hpp"/u);
  assert.match(source, /IDSnowflake::create/u);
  assert.match(source, /\.next\(/u);
  assert.match(source, /\.exportState\(/u);
  assert.match(source, /IDSnowflake::parse/u);
  assert.match(source, /\.dispose\(\)/u);
  assert.match(source, /1735689600000ULL/u);
  assert.doesNotMatch(source, /Date|chrono|system_clock|ofsl[\\/]dsl|cpp[\\/]core|dist[\\/]/iu);
  assert.match(cmake, /ID_SNOWFLAKE_SDK_ROOT/u);
  assert.match(cmake, /ofsl_id_snowflake_cpp_sdk_static/u);
  assert.match(cmake, /ofsl_id_snowflake\.lib/u);
  assert.match(cmake, /add_executable\([^)]*main\.cpp/isu);
  assert.doesNotMatch(cmake, /add_subdirectory|ofsl[\\/]dsl|cpp[\\/]core|dist[\\/]ts|dist[\\/]wasm/iu);
  const config = createSourceFreeCppConfig({ moduleName: 'id_snowflake', releaseVersion: '2.9.0' });
  assert.equal(config.sdkVariableName, 'ID_SNOWFLAKE_SDK_ROOT');
  assert.deepEqual(config.sourceFiles, [cppSource]);
  assert.equal(config.executableName, 'OFSL.CPP.id_snowflake.Example');
});

test('TypeScript/WASM source-free consumer 只调用正式包 public API 并保持 bigint 精度', () => {
  const source = readFileSync(tsSource, 'utf8');
  assert.match(source, /from ['"]@openfsn\/ofsl-id['"]/u);
  assert.match(source, /from ['"]@openfsn\/ofsl-runtime['"]/u);
  for (const method of ['create', 'next', 'exportState', 'dispose', 'parse']) assert.match(source, new RegExp(`(?:IDSnowflake\\.)?${method}`, 'u'));
  assert.match(source, /1735689600000n/u);
  assert.match(source, /251658653696n/u);
  assert.match(source, /251662848000n/u);
  assert.match(source, /bigint|n[;,)]/u);
  assert.doesNotMatch(source, /Date\.now|new Date|process\.cwd|dist[\\/]ts|dist[\\/]wasm|generate-from-idl|materialize/u);
});
