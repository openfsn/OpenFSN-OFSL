import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { buildStagedPackageManifest } from '../../scripts/sdk/materialize-package-manifest.mjs';
import { artifactsDirectoryForRoot, parseArtifactRoot, parseOutputRoot, repoRoot } from '../../scripts/sdk/sdk-packages.mjs';

function createPackageJson(overrides = {}) {
  return {
    name: '@openfsn/test',
    exports: {
      '.': {
        'openfsn-src': './Index.ts',
        types: './Index.d.ts',
        default: './Index.js',
      },
    },
    files: ['Index.ts', 'Index.d.ts', 'Index.js', 'owners'],
    ...overrides,
  };
}

test('TS/JS main 与 types 只接受 canonical package-relative target', () => {
  const invalidTargets = [
    '/absolute.js',
    'C:/absolute.js',
    'https://example.test/module.js',
    'file:///module.js',
    './module\\escape.js',
    '././module.js',
    './../module.js',
    './nested/../../module.js',
    './',
  ];
  for (const packageKind of ['ts', 'js']) {
    for (const field of ['main', 'types']) {
      for (const target of invalidTargets) {
        assert.throws(
          () => buildStagedPackageManifest(createPackageJson({ [field]: target }), packageKind),
          /package-relative|路径非法/i,
          `${packageKind}.${field} accepted ${target}`,
        );
      }
    }
  }
});

test('TS/JS nested exports 只接受 canonical package-relative target', () => {
  const invalidTargets = [
    '/absolute.js',
    'https://example.test/module.js',
    './module\\escape.js',
    '././module.js',
    './../module.js',
    './nested/../../module.js',
  ];
  for (const packageKind of ['ts', 'js']) {
    for (const target of invalidTargets) {
      assert.throws(
        () => buildStagedPackageManifest(createPackageJson({
          exports: { '.': { types: target } },
        }), packageKind),
        /package-relative|路径非法/i,
        `${packageKind}.exports accepted ${target}`,
      );
    }
  }
});

test('TS/JS files 只接受安全相对路径并正规化 ./ 前缀', () => {
  const invalidEntries = [
    '/absolute.js',
    'C:/absolute.js',
    'https://example.test/module.js',
    'file:///module.js',
    'module\\escape.js',
    '.',
    '././module.js',
    '../module.js',
    './nested/../../module.js',
  ];
  for (const packageKind of ['ts', 'js']) {
    for (const entry of invalidEntries) {
      assert.throws(
        () => buildStagedPackageManifest(createPackageJson({ files: [entry] }), packageKind),
        /package-relative|路径非法/i,
        `${packageKind}.files accepted ${entry}`,
      );
    }
  }
  assert.deepEqual(
    buildStagedPackageManifest(createPackageJson({
      files: ['./Index.ts', './Index.d.ts', './Index.js', './owners/', './package.json'],
    }), 'ts').files,
    ['src/Index.ts', 'dist/Index.d.ts', 'dist/Index.js', 'src/owners', 'dist/owners', 'package.json'],
  );
});

test('staged TS package 保留配置 API 清单目录在 package 根', () => {
  assert.deepEqual(
    buildStagedPackageManifest(createPackageJson({
      files: ['docs/api', 'Index.ts', 'Index.d.ts', 'Index.js'],
    }), 'ts').files,
    ['docs/api', 'src/Index.ts', 'dist/Index.d.ts', 'dist/Index.js'],
  );
  assert.deepEqual(
    buildStagedPackageManifest(createPackageJson({
      files: ['reference/public-api', 'Index.ts'],
    }), 'ts', { apiPath: 'reference/public-api/base.json' }).files,
    ['reference/public-api', 'src/Index.ts'],
  );
});

test('权限目录在 staged TS/JS 包中保留 package 根 metadata 路径', () => {
  for (const kind of ['ts', 'js']) {
    const manifest = buildStagedPackageManifest(createPackageJson({
      files: ['metadata/permission-catalog', 'Index.js'],
      exports: { '.': './Index.js', './permissions': './metadata/permission-catalog/crypto.json' },
    }), kind);
    assert.equal(manifest.files.includes('metadata/permission-catalog'), true);
    assert.equal(manifest.exports['./permissions'], './metadata/permission-catalog/crypto.json');
  }
});

test('staged TS package 的 API export 保持配置的 package 根相对路径', () => {
  const apiPath = 'reference/public-api/base.api.json';
  const staged = buildStagedPackageManifest(createPackageJson({
    exports: {
      '.': { types: './Index.d.ts', default: './Index.js' },
      './api': `./${apiPath}`,
    },
    files: ['reference/public-api', 'Index.d.ts', 'Index.js'],
  }), 'ts', { apiPath });

  assert.equal(staged.exports['./api'], `./${apiPath}`);
  assert.deepEqual(staged.files, ['reference/public-api', 'dist/Index.d.ts', 'dist/Index.js']);
});

test('JS 仅删除 condition 位置的 openfsn-src 并保留合法同名子路径', () => {
  const staged = buildStagedPackageManifest(createPackageJson({
    exports: {
      '.': {
        'openfsn-src': './Index.ts',
        default: './Index.js',
      },
      './openfsn-src': {
        default: './owners/openfsn-src.js',
      },
      './nested': {
        'openfsn-src': './nested/Source.ts',
        default: './nested/index.js',
      },
    },
  }), 'js');
  assert.deepEqual(staged.exports, {
    '.': { default: './Index.js' },
    './openfsn-src': { default: './owners/openfsn-src.js' },
    './nested': { default: './nested/index.js' },
  });
  assert.throws(
    () => buildStagedPackageManifest(createPackageJson({
      exports: { '.': { 'openfsn-src': './Index.ts' } },
    }), 'js'),
    /移除 openfsn-src 后不得为空/,
  );
});

test('exports 拒绝混合 subpath 与 condition map 键', () => {
  assert.throws(
    () => buildStagedPackageManifest(createPackageJson({
      exports: {
        '.': './Index.js',
        'openfsn-src': './legacy.js',
      },
    }), 'js'),
    /exports.*键|subpath/i,
  );
});

test('pack 与四个 offline consumer 接受 candidate artifact-root 且默认仍指向仓库产物', () => {
  const outputRoot = mkdtempSync(resolve(repoRoot, 'temp/plan0042-pack-output-root-'));
  try {
    writeFileSync(resolve(outputRoot, 'README.md'), '中文说明：本夹具仅验证候选 artifact-root 参数路由。\n', 'utf8');
    const candidateArtifacts = artifactsDirectoryForRoot(outputRoot);
    mkdirSync(candidateArtifacts, { recursive: true });
    assert.equal(parseOutputRoot(['--output-root', outputRoot]), outputRoot);
    assert.equal(parseArtifactRoot(['--artifact-root', candidateArtifacts]), candidateArtifacts);
    assert.equal(parseArtifactRoot([`--artifact-root=${candidateArtifacts}`]), candidateArtifacts);
    assert.equal(parseArtifactRoot([]), artifactsDirectoryForRoot(repoRoot));
    assert.throws(() => parseArtifactRoot(['--artifact-root', resolve(repoRoot, 'tests')]), /仓库根|temp|root/u);
  } finally {
    const relation = relative(resolve(repoRoot, 'temp'), outputRoot);
    assert.notEqual(relation, '..');
    assert.equal(relation.startsWith(`..${sep}`), false);
    rmSync(outputRoot, { recursive: true, force: true });
  }
});
