// package metadata gate 可执行契约：官方 workspace 包必须声明 openfsn 元数据并满足依赖层级约束。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPackageMetadata } from '../../scripts/quality/check-package-metadata.mjs';

test('OpenFSN 官方包元数据门禁通过', () => {
  const result = checkPackageMetadata();

  assert.deepEqual(result.failures, []);
  assert.equal(result.packageCount, 3);
});

test('OpenFSN 官方包元数据必须声明模块归属和宿主面', () => {
  const result = checkPackageMetadata({
    packagePaths: ['packages/demo/package.json'],
    readPackageJson: () => ({
      name: '@openfsn/demo',
      openfsn: {
        kind: 'tooling',
        owner: 'ofsl',
        visibility: 'internal',
        dependencyTier: 'zero',
        officialMaintainer: 'OpenFSN OFSL Maintainers',
        summary: 'demo package',
      },
    }),
  });

  const output = result.failures.join('\n');
  assert.match(output, /缺少必需字段 modules/);
  assert.match(output, /缺少必需字段 supportedHosts/);
});

test('dependencyTier=minimal 必须解释依赖用途和替代方案', () => {
  const result = checkPackageMetadata({
    packagePaths: ['packages/demo/package.json'],
    readPackageJson: () => createPackage({
      dependencies: {
        typescript: '^5.8.3',
      },
      openfsn: {
        dependencyTier: 'minimal',
      },
    }),
  });

  assert.match(result.failures.join('\n'), /缺少必需字段 dependencyNotes/);
});

test('dependencyTier=zero 禁止 runtime、peer 和 bundled 依赖', () => {
  const result = checkPackageMetadata({
    packagePaths: ['packages/demo/package.json'],
    readPackageJson: () => createPackage({
      dependencies: {
        leftpad: '^1.0.0',
      },
      peerDependencies: {
        react: '^19.0.0',
      },
      bundledDependencies: ['native-helper'],
    }),
  });

  const output = result.failures.join('\n');
  assert.match(output, /dependencies: dependencyTier=zero 禁止 runtime dependency \(leftpad\)/);
  assert.match(output, /peerDependencies: dependencyTier=zero 禁止 runtime dependency \(react\)/);
  assert.match(output, /bundledDependencies: dependencyTier=zero 禁止 runtime dependency \(native-helper\)/);
});

function createPackage(overrides = {}) {
  return {
    name: '@openfsn/demo',
    private: true,
    openfsn: {
      kind: 'tooling',
      owner: 'ofsl',
      visibility: 'internal',
      modules: ['_tooling'],
      supportedHosts: ['node'],
      dependencyTier: 'zero',
      officialMaintainer: 'OpenFSN OFSL Maintainers',
      summary: 'demo package',
      ...(overrides.openfsn ?? {}),
    },
    ...Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== 'openfsn')),
  };
}
