import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');
const runners = [
  'scripts/examples/ofstd-v2/build-typescript.mjs',
  'scripts/examples/ofstd-v2/run-web.mjs',
  'scripts/examples/ofstd-v2/build-cpp.mjs',
  'scripts/examples/ofstd-v2/run-cpp.mjs',
];

test('TypeScript consumer 离线安装固定使用项目内 npm cache', () => {
  const source = readFileSync(path.resolve(root, 'scripts/examples/ofstd-v2/build-typescript.mjs'), 'utf8');
  assert.match(source, /resolveProjectNpmCacheEnvironment/u);
});
const registry = readJson('ofsl/registry/modules.json');
const consumerManifest = readJson('dist/sdk/consumer/consumer-manifest.json');
const units = registry.sdkCompositions?.ofstd?.contractUnits ?? [];
const packageRows = units.map((unit) => {
  const packageName = unit === 'foundation' ? '@openfsn/ofstd' : `@openfsn/ofsl-${unit}`;
  assert.ok(
    consumerManifest.packages?.some((row) => row.kind === 'npm' && row.module === unit && row.name === packageName),
    `正式 consumer manifest 缺少 ${packageName}`,
  );
  return {
    unit,
    packageName,
    packageDirectory: path.join(root, 'examples/ofstd-v2/packages/@openfsn', packageName.slice('@openfsn/'.length)),
  };
});

function readJson(relativePath) {
  return JSON.parse(readFileSync(path.join(root, relativePath), 'utf8'));
}

test('消费者 runner 全部存在并以 temp/examples/ofstd-v2 为唯一写入根', () => {
  for (const runner of runners) {
    const absolutePath = path.join(root, runner);
    assert.ok(existsSync(absolutePath), `缺少消费者 runner：${runner}`);
    const source = readFileSync(absolutePath, 'utf8');
    const bindsTempRoot = /temp[\\/]+examples[\\/]+ofstd-v2|['"]temp['"]\s*,\s*['"]examples['"]\s*,\s*['"]ofstd-v2['"]/.test(source);
    const reusesPreparedRunRoot = /run-(?:web|cpp)\.mjs$/.test(runner)
      && /buildConsumers/.test(source)
      && /\.\/build-(?:typescript|cpp)\.mjs/.test(source);
    assert.ok(bindsTempRoot || reusesPreparedRunRoot, `${runner} 未绑定受控 temp 根`);
    assert.doesNotMatch(source, /generate-from-idl|pack:sdk|materialize:sdk|build:profiles/, `${runner} 不得生成或修补 SDK`);
    const delegatesPackageSelection = runner.endsWith('run-web.mjs') && /buildConsumers\(args/.test(source);
    assert.ok(/--package/.test(source) || delegatesPackageSelection, `${runner} 必须支持逐包选择`);
    assert.ok(/--all/.test(source) || delegatesPackageSelection, `${runner} 必须支持聚合入口`);
  }
});

test('每个 package 的 C++ 构建只接受对应 public headers、静态依赖闭包和示例自身源码', () => {
  assert.equal(packageRows.length, 11, 'OFSTD package-first 必须覆盖 11 个正式 package');
  for (const row of packageRows) {
    const cmakePath = path.join(row.packageDirectory, 'cpp/CMakeLists.txt');
    assert.ok(existsSync(cmakePath), `缺少 ${row.packageName} CMakeLists.txt`);
    const source = readFileSync(cmakePath, 'utf8');
    assert.match(source, /add_executable\s*\(/, `${row.packageName} 缺少独立 C++ target`);
    assert.match(source, new RegExp(`OFSTD\\.CPP\\.${row.unit}\\.Example`), `${row.packageName} 缺少逐包 EXE 名称`);
    assert.match(source, /src[\\/]main\.cpp/, `${row.packageName} 缺少示例自身 main.cpp`);
    assert.doesNotMatch(source, /OFSTD_UNITS|add_subdirectory|dist[\\/].*[\\/]src[\\/]|cpp[\\/](?:core|c_api)[\\/]/i);
    assert.doesNotMatch(source, /ExampleSuite\.cpp/, `${row.packageName} 仍引用聚合 C++ 源码`);
  }
});

test('C++ package-first 不再只构建 all-11 aggregate EXE', () => {
  const aggregateCmake = readFileSync(path.join(root, 'examples/ofstd-v2/cpp/CMakeLists.txt'), 'utf8');
  assert.doesNotMatch(aggregateCmake, /ofstd_cpp_console_examples|ExampleSuite\.cpp|OFSTD_UNITS/,
    '旧 aggregate all-11 C++ EXE 不得继续作为唯一入口');
});

test('逐包 runner 不得以固定 11 case 聚合清单替代 package 选择', () => {
  const runnerSources = runners.map((runner) => readFileSync(path.join(root, runner), 'utf8'));
  for (const source of runnerSources) {
    assert.doesNotMatch(source, /OFSTD-(?:FOUNDATION|NUMERIC|MATH|BINARY|MEMORY|COLLECTIONS|TIME|DETERMINISTIC-RANDOM|ATOMIC|SYNCHRONIZATION|EXECUTION)-001/);
  }
});
