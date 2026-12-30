// TS 生态包工程标准与 DAG 静态门禁（check-package-ts-standard.mjs）正负例单元测试。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

import {
  checkPackageTsStandard,
  MAX_TS_SOURCE_BYTES,
  PACKAGE_DAG_LAYERS,
} from '../../scripts/quality/check-package-ts-standard.mjs';
import { repoRoot } from '../config/testSupport.mjs';

const tempBase = resolve(repoRoot, 'temp');
const schema = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/schema/package-metadata.v1.schema.json'), 'utf8'));

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function makeFixtureRoot(t, prefix) {
  mkdirSync(tempBase, { recursive: true });
  const dir = mkdtempSync(join(tempBase, prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeText(join(dir, 'README.md'), '本目录仅用于包级 TS 标准门禁单测，测试结束后删除。\n');
  return dir;
}

function createValidPackagesFixture(rootDir) {
  writeText(join(rootDir, 'package.json'), `${JSON.stringify({
    name: 'openfsn-ofsl-fixture',
    private: true,
    workspaces: PACKAGE_DAG_LAYERS.map((entry) => entry.dir),
  }, null, 2)}\n`);

  for (const pkg of PACKAGE_DAG_LAYERS) {
    const pkgDir = join(rootDir, pkg.dir);
    writeText(join(pkgDir, 'tsconfig.json'), '{"extends":"../../tsconfig.packages.base.json"}\n');
    writeText(join(pkgDir, 'src/index.ts'), '// 简体中文注释：合法 TS 源文件。\nexport const ok = true;\n');
    writeText(join(pkgDir, 'package.json'), `${JSON.stringify({
      name: pkg.name,
      version: '1.0.0',
      type: 'module',
      license: 'Apache-2.0',
      exports: {
        '.': {
          types: './dist/index.d.ts',
          import: './dist/index.js',
        },
      },
      openfsn: {
        kind: 'tooling',
        owner: 'ofsl',
        visibility: 'public',
        modules: ['_tooling'],
        supportedHosts: ['node'],
        dependencyTier: 'zero',
        officialMaintainer: 'OpenFSN OFSL Maintainers',
        summary: '包级 TS 标准测试夹具',
      },
    }, null, 2)}\n`);
  }
}

test('正例：仓库全部 10 个包通过 TS 工程标准与 DAG 门禁', () => {
  const result = checkPackageTsStandard();
  assert.equal(result.valid, true, result.failures.join('\n'));
  assert.equal(result.packageCount, 10);
  assert.ok(result.checkedTsFiles >= 50);
  assert.deepEqual(result.failures, []);
});

test('负例：workspaces 拒绝通配符与 packages/docs，且拦截缺少包', (t) => {
  const rootDir = makeFixtureRoot(t, 'pkg-ts-std-ws-');
  createValidPackagesFixture(rootDir);
  writeText(join(rootDir, 'package.json'), `${JSON.stringify({
    name: 'openfsn-ofsl-fixture',
    private: true,
    workspaces: ['packages/*', 'packages/docs'],
  }, null, 2)}\n`);

  const result = checkPackageTsStandard({ sourceRoot: rootDir, schema });
  assert.equal(result.valid, false);
  assert.ok(result.failures.some((msg) => msg.includes('禁止使用通配符')), result.failures.join('\n'));
  assert.ok(result.failures.some((msg) => msg.includes('packages/docs')), result.failures.join('\n'));
  assert.ok(result.failures.some((msg) => msg.includes('缺少必需的本仓包')), result.failures.join('\n'));
});

test('负例：拦截手写 src/*.js、缺 tsconfig、非 Apache-2.0、./src/ 导出及超 40KB 文件', (t) => {
  const rootDir = makeFixtureRoot(t, 'pkg-ts-std-rules-');
  createValidPackagesFixture(rootDir);

  writeText(join(rootDir, 'packages/package-config/src/legacy.js'), 'export const bad = 1;\n');
  rmSync(join(rootDir, 'packages/ofsl-log-kit/tsconfig.json'));
  writeText(join(rootDir, 'packages/ofsl-generator/package.json'), `${JSON.stringify({
    name: '@openfsn/ofsl-generator',
    version: '1.0.0',
    type: 'module',
    license: 'MIT',
    exports: { '.': './src/index.ts' },
    openfsn: {
      kind: 'tooling',
      owner: 'ofsl',
      visibility: 'public',
      modules: ['_tooling'],
      supportedHosts: ['node'],
      dependencyTier: 'zero',
      officialMaintainer: 'OpenFSN OFSL Maintainers',
      summary: '负例',
    },
  }, null, 2)}\n`);
  writeText(join(rootDir, 'packages/ofsl-matrix-kit/src/oversized.ts'), `// 中文注释\nexport const s = "${'a'.repeat(MAX_TS_SOURCE_BYTES)}";\n`);

  const result = checkPackageTsStandard({ sourceRoot: rootDir, schema });
  assert.equal(result.valid, false);
  assert.ok(result.failures.some((msg) => msg.includes('禁止存在手写 JS 文件')), result.failures.join('\n'));
  assert.ok(result.failures.some((msg) => msg.includes('packages/ofsl-log-kit/tsconfig.json')), result.failures.join('\n'));
  assert.ok(result.failures.some((msg) => msg.includes('Apache-2.0')), result.failures.join('\n'));
  assert.ok(result.failures.some((msg) => msg.includes('禁止直接指向 ./src/')), result.failures.join('\n'));
  assert.ok(result.failures.some((msg) => msg.includes('超过上限')), result.failures.join('\n'));
});

test('负例：拦截 Layer 逆向/同层依赖与循环依赖', (t) => {
  const rootDir = makeFixtureRoot(t, 'pkg-ts-std-dag-');
  createValidPackagesFixture(rootDir);

  // Layer A (package-config) 导入 Layer B (ofsl-dsl-compiler)，同时 Layer B 导入 Layer A 形成环
  writeText(
    join(rootDir, 'packages/package-config/src/index.ts'),
    "// 中文注释\nimport '@openfsn/ofsl-dsl-compiler';\nexport const a = 1;\n",
  );
  writeText(
    join(rootDir, 'packages/ofsl-dsl-compiler/src/index.ts'),
    "// 中文注释\nimport '@openfsn/package-config';\nexport const b = 2;\n",
  );

  const result = checkPackageTsStandard({ sourceRoot: rootDir, schema });
  assert.equal(result.valid, false);
  assert.ok(result.failures.some((msg) => msg.includes('禁止依赖同层或高层包')), result.failures.join('\n'));
  assert.ok(result.failures.some((msg) => msg.includes('检测到包间循环依赖')), result.failures.join('\n'));
});
