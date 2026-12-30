import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const taskTempRoot = resolve(repoRoot, 'temp', 'package-config-runtime-impl');

export function createFixtureRoot(prefix = 'fixture-') {
  mkdirSync(taskTempRoot, { recursive: true });
  const readmePath = join(taskTempRoot, 'README.md');
  if (!existsSync(readmePath)) {
    writeFileSync(
      readmePath,
      '此目录由 package-config runtime 实现与 focused 测试临时使用；只保存本任务可再生成的验证数据。\n',
      'utf8',
    );
  }
  return mkdtempSync(join(taskTempRoot, prefix));
}

export function removeFixtureRoot(fixtureRoot) {
  const resolvedRoot = resolve(fixtureRoot);
  const allowedPrefix = `${taskTempRoot}${sep}`;
  assert.ok(
    resolvedRoot.toLowerCase().startsWith(allowedPrefix.toLowerCase()),
    `拒绝清理任务临时根目录之外的路径：${resolvedRoot}`,
  );
  rmSync(resolvedRoot, { recursive: true, force: true });
}

export function baseConfig(overrides = {}) {
  const config = {
    $schema: './packages/package-config/schema/openfsn-package.v1.schema.json',
    schemaVersion: 1,
    name: '@openfsn/sample',
    version: '1.2.3',
    organization: 'OpenFSN',
    description: '测试产品配置',
    license: 'Apache-2.0',
    private: true,
    repositoryURL: 'https://github.com/openfsn/sample/',
    homepageURL: 'https://openfsn.org',
    bugsURL: 'https://openfsn.org/bug/',
    author: 'json ning',
    authorEmail: 'ofsl@openfsn.org',
    documentation: 'README.md',
    keywords: ['openfsn', 'sdk'],
    dependencies: {},
    buildDependencies: {
      '@openfsn/codegen-kit': '0.8.0',
      '@openfsn/package-config': '1.0.0',
    },
    directories: {
      source: ['ofsl/dsl', 'cpp'],
      output: 'dist',
      generated: 'generated',
      build: 'build',
      sdk: 'sdk',
      libraries: 'lib',
      packages: '_artifacts',
    },
    build: {
      mode: 'development',
      platforms: ['web', 'windows'],
    },
    extensions: {},
  };
  return { ...config, ...overrides };
}

export function writePackageConfig(sourceRoot, config, filename = 'openfsn.package.json') {
  const configPath = join(sourceRoot, filename);
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  return configPath;
}
