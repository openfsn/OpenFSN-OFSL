import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import {
  PackageConfigError,
  resolvePackagePaths,
} from '@openfsn/package-config';
import { baseConfig, createFixtureRoot, removeFixtureRoot } from './testSupport.mjs';

test('development 默认路径按 version 隔离且解析过程不创建目录', () => {
  const sourceRoot = createFixtureRoot('development-paths-');
  try {
    const config = baseConfig();
    const paths = resolvePackagePaths(config, { sourceRoot });
    const canonicalRoot = realpathSync(sourceRoot);

    assert.equal(paths.sourceRoot, canonicalRoot);
    assert.equal(paths.outputBaseRoot, canonicalRoot);
    assert.deepEqual(paths.source, [join(canonicalRoot, 'ofsl', 'dsl'), join(canonicalRoot, 'cpp')]);
    assert.equal(paths.outputRoot, join(canonicalRoot, 'dist'));
    assert.equal(paths.runRoot, join(canonicalRoot, 'dist', 'development', '1.2.3'));
    assert.equal(paths.generated, join(paths.runRoot, 'generated'));
    assert.equal(paths.build, join(paths.runRoot, 'build'));
    assert.equal(paths.sdk, join(paths.runRoot, 'sdk'));
    assert.equal(paths.libraries, join(paths.runRoot, 'lib'));
    assert.equal(paths.packages, join(paths.runRoot, '_artifacts'));
    assert.equal(paths.mode, 'development');
    assert.equal(paths.version, '1.2.3');
    assert.equal(paths.candidateId, null);
    assert.equal(existsSync(paths.runRoot), false);
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('development 模式拒绝非空 candidateId', () => {
  const sourceRoot = createFixtureRoot('development-candidate-');
  try {
    assert.throws(
      () => resolvePackagePaths(baseConfig(), { sourceRoot, candidateId: 'candidate-42' }),
      (error) => error instanceof PackageConfigError
        && error.diagnostics.some((item) => item.path === 'candidateId'),
    );
    for (const candidateId of [undefined, null]) {
      assert.equal(resolvePackagePaths(baseConfig(), { sourceRoot, candidateId }).candidateId, null);
    }
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('release 可显式覆盖默认 mode，并只解析 candidates/<version>/<candidateId>', () => {
  const sourceRoot = createFixtureRoot('release-paths-');
  const outputBaseRoot = createFixtureRoot('release-output-');
  try {
    const paths = resolvePackagePaths(baseConfig(), {
      sourceRoot,
      outputBaseRoot,
      mode: 'release',
      candidateId: 'candidate-42',
    });
    const expectedBase = realpathSync(outputBaseRoot);

    assert.equal(paths.outputBaseRoot, expectedBase);
    assert.equal(paths.outputRoot, join(expectedBase, 'dist'));
    assert.equal(paths.runRoot, join(expectedBase, 'dist', 'candidates', '1.2.3', 'candidate-42'));
    assert.equal(paths.mode, 'release');
    assert.equal(paths.candidateId, 'candidate-42');
    assert.ok(!paths.runRoot.includes(`${join('dist', 'releases')}`));
  } finally {
    removeFixtureRoot(sourceRoot);
    removeFixtureRoot(outputBaseRoot);
  }
});

test('源码与输出路径归一化分隔符并拒绝绝对、越界及环境变量路径', () => {
  const sourceRoot = createFixtureRoot('path-inputs-');
  try {
    const config = baseConfig();
    config.directories.source = ['src\\core', 'cpp/native'];
    config.directories.output = 'dist\\artifacts';
    config.directories.generated = 'generated\\code';
    const paths = resolvePackagePaths(config, { sourceRoot });

    assert.deepEqual(paths.source, [
      join(realpathSync(sourceRoot), 'src', 'core'),
      join(realpathSync(sourceRoot), 'cpp', 'native'),
    ]);
    assert.equal(paths.outputRoot, join(realpathSync(sourceRoot), 'dist', 'artifacts'));
    assert.equal(paths.generated, join(paths.runRoot, 'generated', 'code'));

    for (const invalidPath of [
      '../outside',
      'src/../outside',
      './generated',
      'C:\\outside',
      '\\\\server\\share',
      '%TEMP%\\output',
      '$HOME/output',
      '${HOME}/output',
    ]) {
      const invalid = baseConfig();
      invalid.directories.output = invalidPath;
      assert.throws(
        () => resolvePackagePaths(invalid, { sourceRoot }),
        (error) => error instanceof PackageConfigError
          && error.diagnostics.some((item) => item.path === 'directories.output'),
        `expected ${invalidPath} to be rejected`,
      );
    }
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('candidateId 必须是单一路径安全标识符', () => {
  const sourceRoot = createFixtureRoot('candidate-id-');
  try {
    for (const candidateId of [
      undefined,
      '',
      '.',
      '..',
      '../outside',
      'nested\\candidate',
      'C:\\candidate',
      '\\\\server\\candidate',
      'CON',
      'candidate.',
      '%TEMP%',
    ]) {
      assert.throws(
        () => resolvePackagePaths(baseConfig(), {
          sourceRoot,
          mode: 'release',
          candidateId,
        }),
        (error) => error instanceof PackageConfigError
          && error.diagnostics.some((item) => item.path === 'candidateId'),
        `expected ${String(candidateId)} to be rejected`,
      );
    }
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('输出分类目录不得互相重叠，也不得覆盖源码目录', () => {
  const sourceRoot = createFixtureRoot('path-overlap-');
  try {
    for (const mutate of [
      (config) => { config.directories.sdk = config.directories.generated; },
      (config) => { config.directories.sdk = 'generated/sdk'; },
      (config) => {
        config.directories.sdk = process.platform === 'win32' ? 'BUILD/cache' : 'build/cache';
      },
      (config) => { config.directories.output = 'ofsl/dsl'; },
      (config) => { config.directories.source = ['dist']; },
    ]) {
      const config = baseConfig();
      mutate(config);
      assert.throws(
        () => resolvePackagePaths(config, { sourceRoot }),
        (error) => error instanceof PackageConfigError
          && error.diagnostics.some((item) => item.code === 'CONFIG_PATH_OVERLAP'),
      );
    }
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('输出基目录落入源码树时拒绝解析', () => {
  const sourceRoot = createFixtureRoot('output-inside-source-');
  const outputBaseRoot = join(sourceRoot, 'cpp', 'build-root');
  try {
    mkdirSync(outputBaseRoot, { recursive: true });

    assert.throws(
      () => resolvePackagePaths(baseConfig(), { sourceRoot, outputBaseRoot }),
      (error) => error instanceof PackageConfigError
        && error.diagnostics.some((item) => item.code === 'CONFIG_PATH_OVERLAP'),
    );
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('既存 output symlink/Junction 越过授权 outputBaseRoot 时拒绝解析', (context) => {
  const tempRoot = createFixtureRoot('output-link-');
  const sourceRoot = join(tempRoot, 'source');
  const outputBaseRoot = join(tempRoot, 'output-base');
  const escapedTarget = join(tempRoot, 'escaped-target');
  try {
    mkdirSync(sourceRoot, { recursive: true });
    mkdirSync(outputBaseRoot, { recursive: true });
    mkdirSync(escapedTarget, { recursive: true });
    try {
      symlinkSync(
        escapedTarget,
        join(outputBaseRoot, 'dist'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) {
        context.skip(`当前环境不允许创建目录 symlink/Junction：${error.code}`);
        return;
      }
      throw error;
    }

    assert.throws(
      () => resolvePackagePaths(baseConfig(), { sourceRoot, outputBaseRoot }),
      (error) => error instanceof PackageConfigError
        && error.diagnostics.some((item) => item.code === 'CONFIG_OUTPUT_LINK_ESCAPE'),
    );
  } finally {
    removeFixtureRoot(tempRoot);
  }
});

test('既存 output link 指向同一授权根中的其他版本也拒绝解析', (context) => {
  const tempRoot = createFixtureRoot('output-version-link-');
  const sourceRoot = join(tempRoot, 'source');
  const outputBaseRoot = join(tempRoot, 'output-base');
  const previousVersionSdk = join(outputBaseRoot, 'dist', 'releases', '1.0.0', 'sdk');
  const currentVersionSdk = join(outputBaseRoot, 'dist', 'development', '2.0.0', 'sdk');
  try {
    mkdirSync(sourceRoot, { recursive: true });
    mkdirSync(previousVersionSdk, { recursive: true });
    mkdirSync(join(outputBaseRoot, 'dist', 'development', '2.0.0'), { recursive: true });
    try {
      symlinkSync(
        previousVersionSdk,
        currentVersionSdk,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) {
        context.skip(`当前环境不允许创建目录 symlink/Junction：${error.code}`);
        return;
      }
      throw error;
    }

    assert.throws(
      () => resolvePackagePaths(baseConfig({ version: '2.0.0' }), { sourceRoot, outputBaseRoot }),
      (error) => error instanceof PackageConfigError
        && error.diagnostics.some((item) => item.code === 'CONFIG_OUTPUT_LINK_ESCAPE'),
    );
  } finally {
    removeFixtureRoot(tempRoot);
  }
});

test('显式 sourceRoot symlink/Junction 是允许的信任边界', (context) => {
  const tempRoot = createFixtureRoot('source-root-link-');
  const realSourceRoot = join(tempRoot, 'real-source');
  const linkedSourceRoot = join(tempRoot, 'source-alias');
  try {
    mkdirSync(realSourceRoot, { recursive: true });
    try {
      symlinkSync(
        realSourceRoot,
        linkedSourceRoot,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) {
        context.skip(`当前环境不允许创建目录 symlink/Junction：${error.code}`);
        return;
      }
      throw error;
    }

    const paths = resolvePackagePaths(baseConfig(), { sourceRoot: linkedSourceRoot });

    assert.equal(paths.sourceRoot, realpathSync(realSourceRoot));
    assert.equal(paths.outputBaseRoot, realpathSync(realSourceRoot));
  } finally {
    removeFixtureRoot(tempRoot);
  }
});
