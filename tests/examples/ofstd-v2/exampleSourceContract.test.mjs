import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');
const caseIds = [
  'OFSTD-FOUNDATION-001',
  'OFSTD-NUMERIC-001',
  'OFSTD-MATH-001',
  'OFSTD-BINARY-001',
  'OFSTD-MEMORY-001',
  'OFSTD-COLLECTIONS-001',
  'OFSTD-TIME-001',
  'OFSTD-DETERMINISTIC-RANDOM-001',
  'OFSTD-ATOMIC-001',
  'OFSTD-SYNCHRONIZATION-001',
  'OFSTD-EXECUTION-001',
];

const requiredRootFiles = [
  'examples/ofstd-v2/README.md',
  'examples/ofstd-v2/shared/packageCatalog.mjs',
  'scripts/examples/ofstd-v2/build-typescript.mjs',
  'scripts/examples/ofstd-v2/run-web.mjs',
  'scripts/examples/ofstd-v2/build-cpp.mjs',
  'scripts/examples/ofstd-v2/run-cpp.mjs',
];

const registry = readJson('ofsl/registry/modules.json');
const consumerManifest = readJson('dist/sdk/consumer/consumer-manifest.json');
const units = registry.sdkCompositions?.ofstd?.contractUnits ?? [];
const packageRows = units.map((unit, index) => {
  const packageName = unit === 'foundation' ? '@openfsn/ofstd' : `@openfsn/ofsl-${unit}`;
  assert.ok(
    consumerManifest.packages?.some((row) => row.kind === 'npm' && row.module === unit && row.name === packageName),
    `正式 consumer manifest 缺少 ${packageName}`,
  );
  return {
    unit,
    packageName,
    packageDirectory: `examples/ofstd-v2/packages/@openfsn/${packageName.slice('@openfsn/'.length)}`,
    caseId: caseIds[index],
  };
});

function read(relativePath) {
  const absolutePath = path.join(root, relativePath);
  assert.ok(existsSync(absolutePath), `缺少计划交付文件：${relativePath}`);
  assert.ok(statSync(absolutePath).size < 40_000, `文件超过 40K：${relativePath}`);
  return readFileSync(absolutePath, 'utf8');
}

function readJson(relativePath) {
  return JSON.parse(readFileSync(path.join(root, relativePath), 'utf8'));
}

function readDirectory(relativePath) {
  const absolutePath = path.join(root, relativePath);
  assert.ok(existsSync(absolutePath), `缺少计划目录：${relativePath}`);
  assert.equal(statSync(absolutePath).isDirectory(), true, `计划路径不是目录：${relativePath}`);
  return absolutePath;
}

function listFiles(relativePath) {
  const absolutePath = readDirectory(relativePath);
  const files = [];
  const visit = (directory, relativeDirectory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const child = path.join(directory, entry.name);
      const childRelative = path.join(relativeDirectory, entry.name).replaceAll('\\', '/');
      if (entry.isDirectory()) visit(child, childRelative);
      else if (entry.isFile()) files.push(childRelative);
    }
  };
  visit(absolutePath, relativePath);
  return files.sort();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('Plan0037 package-first 目录和逐包交付文件齐全且保持单文件小于 40K', () => {
  for (const relativePath of requiredRootFiles) {
    read(relativePath);
  }
  readDirectory('examples/ofstd-v2/shared/typescript');
  readDirectory('examples/ofstd-v2/shared/cpp');
  const packageRoot = readDirectory('examples/ofstd-v2/packages/@openfsn');
  const actualPackageDirectories = readdirSync(packageRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(
    actualPackageDirectories,
    packageRows.map((row) => row.packageName.slice('@openfsn/'.length)).sort(),
    'package-first 目录必须精确覆盖 11 个正式 package 名称',
  );
  for (const row of packageRows) {
    for (const relativePath of [
      `${row.packageDirectory}/README.md`,
      `${row.packageDirectory}/package.json`,
      `${row.packageDirectory}/typescript/package.json`,
      `${row.packageDirectory}/typescript/tsconfig.json`,
      `${row.packageDirectory}/typescript/src/case.ts`,
      `${row.packageDirectory}/cpp/CMakeLists.txt`,
      `${row.packageDirectory}/cpp/src/main.cpp`,
    ]) read(relativePath);
  }
  assert.equal(packageRows.length, 11, 'OFSTD package-first 必须覆盖 11 个正式 package');
});

test('每个 package 的 TypeScript 与 C++ case 独立且不携带其它 package case', () => {
  for (const row of packageRows) {
    const sources = [
      read(`${row.packageDirectory}/typescript/src/case.ts`),
      read(`${row.packageDirectory}/cpp/src/main.cpp`),
    ];
    for (const source of sources) {
      assert.match(source, new RegExp(escapeRegExp(row.caseId)), `${row.packageName} 缺少本包 case id`);
      for (const otherCaseId of caseIds.filter((caseId) => caseId !== row.caseId)) {
        assert.doesNotMatch(source, new RegExp(escapeRegExp(otherCaseId)), `${row.packageName} 携带其它 package case`);
      }
    }
  }
});

test('共享 host 不保存 case 真源，所有示例源码拒绝内部路径、mock、源码 fallback 与生产器调用', () => {
  const packageFiles = packageRows.flatMap((row) => [
    `${row.packageDirectory}/typescript/src/case.ts`,
    `${row.packageDirectory}/cpp/src/main.cpp`,
    `${row.packageDirectory}/cpp/CMakeLists.txt`,
  ]);
  const sharedFiles = [
    ...listFiles('examples/ofstd-v2/shared').filter((file) => /\.(?:ts|cpp|hpp|mjs)$/.test(file)),
  ];
  assert.ok(sharedFiles.length > 0, 'shared host 必须存在可审计源码');
  const files = [...requiredRootFiles, ...packageFiles, ...sharedFiles]
    .filter((file) => /\.(?:ts|cpp|hpp|mjs)$/.test(file));
  const forbidden = [
    /(?:from|import\s*)[('\"](?:\.\.\/)*ofsl\//,
    /(?:from|import\s*)[('\"](?:\.\.\/)*dist\/(?:ts|cpp_sdk|wasm)\//,
    /add_subdirectory\s*\([^)]*OpenFSN-OFSL/i,
    /\b(?:mock|fake)[A-Z_]/,
    /generate-from-idl|pack:sdk|materialize:sdk|build:profiles/,
  ];
  for (const file of files) {
    const source = read(file);
    for (const pattern of forbidden) {
      assert.doesNotMatch(source, pattern, `${file} 命中禁止模式 ${pattern}`);
    }
  }
  for (const file of sharedFiles) {
    const source = read(file);
    for (const caseId of caseIds) assert.doesNotMatch(source, new RegExp(escapeRegExp(caseId)), `${file} 保存 case 真源`);
    assert.doesNotMatch(source, /@openfsn\/(?:ofstd|ofsl-[A-Za-z0-9_-]+)/, `${file} 直接绑定 SDK package`);
    assert.doesNotMatch(source, /#include\s*[<"][A-Za-z0-9_]+\.hpp[>"]/, `${file} 直接绑定 C++ SDK header`);
  }
  const catalog = read('examples/ofstd-v2/shared/packageCatalog.mjs');
  assert.doesNotMatch(catalog, /@openfsn\/(?:ofstd|ofsl-[A-Za-z0-9_-]+)/, 'package catalog 不得手写 package 清单');
});

test('C++ host 把 UNSUPPORTED 视为允许结果且不把内部异常文本冒充公开错误码', () => {
  const legacyMain = path.join(root, 'examples/ofstd-v2/cpp/src/main.cpp');
  const legacySuite = path.join(root, 'examples/ofstd-v2/cpp/src/ExampleSuite.cpp');
  if (existsSync(legacyMain) && existsSync(legacySuite)) {
    const mainSource = read('examples/ofstd-v2/cpp/src/main.cpp');
    const suiteSource = read('examples/ofstd-v2/cpp/src/ExampleSuite.cpp');
    assert.match(mainSource, /result\.status != "PASS" && result\.status != "UNSUPPORTED"/);
    assert.doesNotMatch(suiteSource, /PublicErrorCode\s*\{[^}]*error\.what\(\)/s);
    assert.match(suiteSource, /OFSLError/);
    return;
  }
  const sharedCppSources = listFiles('examples/ofstd-v2/shared/cpp')
    .filter((file) => /\.(?:cpp|hpp|mjs)$/.test(file));
  assert.ok(sharedCppSources.length > 0, 'package-first C++ host 必须存在源码');
  const hostSource = sharedCppSources.map((file) => read(file)).join('\n');
  assert.match(hostSource, /result\.status != "PASS" && result\.status != "UNSUPPORTED"/);
  const packageCppSources = packageRows.map((row) => read(`${row.packageDirectory}/cpp/src/main.cpp`)).join('\n');
  assert.doesNotMatch(packageCppSources, /PublicErrorCode\s*\{[^}]*error\.what\(\)/s);
  assert.doesNotMatch(packageCppSources, /\bOFSLError\b/);
  assert.match(packageCppSources, /\.error\(\)|\.code\(\)/);
});

export { caseIds };
