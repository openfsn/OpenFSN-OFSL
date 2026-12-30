import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { validateJsonBySchema } from '@openfsn/codegen-kit';
import {
  PackageConfigError,
  loadPackageConfig,
  validatePackageConfig,
} from '@openfsn/package-config';
import { baseConfig, createFixtureRoot, removeFixtureRoot, repoRoot, writePackageConfig } from './testSupport.mjs';

test('最小身份、严格 SemVer 和可空 metadata 通过校验且不修改输入', () => {
  const config = baseConfig({
    version: '2.0.0-rc.1+build.7',
    repositoryURL: null,
    homepageURL: null,
    bugsURL: null,
    authorEmail: null,
  });
  const original = structuredClone(config);

  const result = validatePackageConfig(config);

  assert.deepEqual(result, { valid: true, errors: [], warnings: [] });
  assert.deepEqual(config, original);
});

test('organization 可缺省或为 null', () => {
  const omitted = baseConfig();
  delete omitted.organization;
  const nullable = baseConfig({ organization: null });

  assert.equal(validatePackageConfig(omitted).valid, true);
  assert.equal(validatePackageConfig(nullable).valid, true);
});

test('缺少 identity、非严格 SemVer 和必需目录结构会返回字段诊断', () => {
  const config = baseConfig({ version: 'v1.2', organization: '' });
  delete config.name;
  delete config.directories;

  const result = validatePackageConfig(config);

  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.path === 'name'));
  assert.ok(result.errors.some((item) => item.path === 'version' && item.code === 'CONFIG_VERSION_INVALID'));
  assert.ok(result.errors.some((item) => item.path === 'organization'));
  assert.ok(result.errors.some((item) => item.path === 'directories'));
});

test('已知标准对象中的拼写错误和无效 dependency 映射值会被拒绝', () => {
  const config = baseConfig();
  config.build.modee = 'release';
  config.directories.generatd = 'generated';
  config.buildDependencies['@openfsn/codegen-kit'] = [];

  const result = validatePackageConfig(config);

  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => item.path === 'build.modee'));
  assert.ok(result.errors.some((item) => item.path === 'directories.generatd'));
  assert.ok(result.errors.some((item) => item.path === 'buildDependencies.@openfsn/codegen-kit'));
});

test('api 元数据路径安全且 load 默认值不触发 catalog 读取', () => {
  const invalid = validatePackageConfig(baseConfig({ api: '../outside.api.json' }));
  assert.ok(invalid.errors.some((item) => item.path === 'api' && item.code === 'CONFIG_PATH_INVALID'));

  const sourceRoot = createFixtureRoot('api-default-');
  try {
    writePackageConfig(sourceRoot, baseConfig());
    const loaded = loadPackageConfig({ sourceRoot });
    assert.equal(loaded.config.api, 'docs/api/base.api.json');
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('未知 optional extension 保留并告警，未知 required extension 拒绝', () => {
  const optionalConfig = baseConfig({
    extensions: {
      'example.optional': { schemaVersion: 1, required: false, options: { retained: true } },
    },
  });

  const optionalResult = validatePackageConfig(optionalConfig);

  assert.equal(optionalResult.valid, true);
  assert.equal(optionalResult.warnings[0].code, 'CONFIG_EXTENSION_UNKNOWN_OPTIONAL');
  assert.deepEqual(optionalConfig.extensions['example.optional'].options, { retained: true });

  const requiredResult = validatePackageConfig({
    ...optionalConfig,
    extensions: {
      'example.required': { schemaVersion: 1, required: true, options: {} },
    },
  });

  assert.equal(requiredResult.valid, false);
  assert.ok(requiredResult.errors.some((item) => item.code === 'CONFIG_EXTENSION_REQUIRED_UNKNOWN'));
});

test('名为 constructor 的 optional extension 不会调用继承的 Object 属性', () => {
  const config = baseConfig({
    extensions: {
      constructor: { schemaVersion: 1, required: false, options: {} },
    },
  });

  const result = validatePackageConfig(config);

  assert.equal(result.valid, true);
  assert.equal(result.warnings[0].code, 'CONFIG_EXTENSION_UNKNOWN_OPTIONAL');
});

test('调用方提供的 extension validator 接收完整 config 并返回标准诊断', () => {
  const config = baseConfig({
    extensions: {
      'example.product': { schemaVersion: 3, required: true, options: { enabled: false } },
    },
  });
  let received;

  const result = validatePackageConfig(config, {
    extensionValidators: {
      'example.product': (extension, { config: fullConfig }) => {
        received = { extension, fullConfig };
        return extension.options.enabled
          ? []
          : [{ code: 'PRODUCT_DISABLED', path: 'options.enabled', message: '产品扩展未启用' }];
      },
    },
  });

  assert.equal(received.extension, config.extensions['example.product']);
  assert.equal(received.fullConfig, config);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((item) => (
    item.code === 'PRODUCT_DISABLED'
    && item.path === 'extensions.example.product.options.enabled'
    && item.message === '产品扩展未启用'
  )));
});

test('load 只读显式 SourceRoot/openfsn.package.json 并补 documentation 默认值', () => {
  const sourceRoot = createFixtureRoot('load-');
  try {
    mkdirSync(sourceRoot, { recursive: true });
    const config = baseConfig({ documentation: undefined });
    delete config.documentation;
    writePackageConfig(sourceRoot, config);
    writeFileSync(join(sourceRoot, 'package.json'), '{"version":"9.9.9"}\n', 'utf8');
    writeFileSync(join(sourceRoot, 'VERSION'), '9.9.9\n', 'utf8');

    const loaded = loadPackageConfig({
      sourceRoot,
      extensionValidators: {
        'openfsn.ofsl': () => [],
      },
    });

    assert.equal(loaded.config.version, '1.2.3');
    assert.equal(loaded.config.documentation, 'README.md');
    assert.equal(loaded.config.api, 'docs/api/base.api.json');
    assert.deepEqual(loaded.warnings, []);
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('load 不从 package.json 或 VERSION 回退，读取失败携带 PackageConfigError diagnostics', () => {
  const sourceRoot = createFixtureRoot('missing-config-');
  try {
    writeFileSync(join(sourceRoot, 'package.json'), '{"version":"9.9.9"}\n', 'utf8');
    writeFileSync(join(sourceRoot, 'VERSION'), '9.9.9\n', 'utf8');

    assert.throws(
      () => loadPackageConfig({ sourceRoot }),
      (error) => error instanceof PackageConfigError
        && error.diagnostics.some((item) => (
          item.code === 'CONFIG_READ_FAILED' && item.path === 'openfsn.package.json'
        )),
    );
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('load 拒绝相对 SourceRoot、损坏 JSON 和 required extension 缺少 validator', () => {
  assert.throws(
    () => loadPackageConfig({ sourceRoot: '.' }),
    (error) => error instanceof PackageConfigError
      && error.diagnostics.some((item) => item.code === 'CONFIG_SOURCE_ROOT_INVALID'),
  );

  const sourceRoot = createFixtureRoot('bad-config-');
  try {
    writeFileSync(join(sourceRoot, 'openfsn.package.json'), '{invalid json', 'utf8');
    assert.throws(
      () => loadPackageConfig({ sourceRoot }),
      (error) => error instanceof PackageConfigError
        && error.diagnostics.some((item) => item.code === 'CONFIG_JSON_INVALID'),
    );

    writePackageConfig(sourceRoot, baseConfig({
      extensions: {
        'openfsn.ofsl': { schemaVersion: 1, required: true, options: {} },
      },
    }));
    assert.throws(
      () => loadPackageConfig({ sourceRoot }),
      (error) => error instanceof PackageConfigError
        && error.diagnostics.some((item) => item.code === 'CONFIG_EXTENSION_REQUIRED_UNKNOWN'),
    );
  } finally {
    removeFixtureRoot(sourceRoot);
  }
});

test('load 拒绝指向外部配置真源的文件 symlink', (context) => {
  const tempRoot = createFixtureRoot('config-link-');
  const sourceRoot = join(tempRoot, 'source');
  const externalConfig = join(tempRoot, 'external.json');
  try {
    mkdirSync(sourceRoot, { recursive: true });
    writePackageConfig(tempRoot, baseConfig(), 'external.json');
    try {
      symlinkSync(externalConfig, join(sourceRoot, 'openfsn.package.json'), 'file');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) {
        context.skip(`当前环境不允许创建文件 symlink：${error.code}`);
        return;
      }
      throw error;
    }

    assert.throws(
      () => loadPackageConfig({ sourceRoot }),
      (error) => error instanceof PackageConfigError
        && error.diagnostics.some((item) => item.code === 'CONFIG_SOURCE_FILE_INVALID'),
    );
  } finally {
    removeFixtureRoot(tempRoot);
  }
});

test('directories.modules.web 支持可选 types 槽位并校验路径、重叠与未知键', () => {
  const schema = JSON.parse(readFileSync(resolve(repoRoot, 'packages/package-config/schema/openfsn-package.v1.schema.json'), 'utf8'));
  const rootManifest = JSON.parse(readFileSync(resolve(repoRoot, 'openfsn.package.json'), 'utf8'));
  assert.equal(rootManifest.directories.modules.web.types, 'types');
  assert.equal(validateJsonBySchema({ schema, data: rootManifest, label: 'root manifest' }).ok, true);
  assert.equal(validatePackageConfig(rootManifest, { extensionValidators: { 'openfsn.ofsl': () => [] } }).valid, true);

  // 兼容未声明 web.types 的既有夹具
  const legacyWeb = structuredClone(rootManifest);
  delete legacyWeb.directories.modules.web.types;
  assert.equal(validateJsonBySchema({ schema, data: legacyWeb, label: 'legacy web without types' }).ok, true);
  assert.equal(validatePackageConfig(legacyWeb, { extensionValidators: { 'openfsn.ofsl': () => [] } }).valid, true);

  // 拒绝目录重叠与越界路径
  const overlapped = structuredClone(rootManifest);
  overlapped.directories.modules.web.types = 'js';
  assert.equal(
    validatePackageConfig(overlapped, { extensionValidators: { 'openfsn.ofsl': () => [] } }).errors
      .some((item) => item.code === 'CONFIG_PATH_OVERLAP' && item.path === 'directories.modules.web.types'),
    true,
  );

  const escaped = structuredClone(rootManifest);
  escaped.directories.modules.web.types = '../types';
  assert.equal(validateJsonBySchema({ schema, data: escaped, label: 'escaped web.types' }).ok, false);
  assert.equal(
    validatePackageConfig(escaped, { extensionValidators: { 'openfsn.ofsl': () => [] } }).errors
      .some((item) => item.code === 'CONFIG_PATH_INVALID' && item.path === 'directories.modules.web.types'),
    true,
  );

  // 保留 additionalProperties: false，继续拒绝未知键
  const unknown = structuredClone(rootManifest);
  unknown.directories.modules.web.unknownSlot = 'extra';
  assert.equal(validateJsonBySchema({ schema, data: unknown, label: 'unknown web key' }).ok, false);
  assert.equal(
    validatePackageConfig(unknown, { extensionValidators: { 'openfsn.ofsl': () => [] } }).errors
      .some((item) => item.code === 'CONFIG_FIELD_UNKNOWN' && item.path === 'directories.modules.web.unknownSlot'),
    true,
  );
});
