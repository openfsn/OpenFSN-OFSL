import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import {
  DEFAULT_PROFILES,
  buildProfileCommands,
  parseArgs,
  assertRegularNonEmptyFile,
  assertProfileManifestSelection,
  readNpmPackageMetadata,
  requiredNativeArtifactPaths,
  resolveProfilePackageIdentity,
  resolveProfiles,
  runActiveProfiles,
  validateProfileArtifacts,
} from '../../scripts/build/build-active-profiles.mjs';
import { expectedMaterializedPaths } from '../../scripts/sdk/materialize-delivery.mjs';
import { buildStagedPackageManifest } from '../../scripts/sdk/materialize-package-manifest.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import {
  createOfslOutputLayoutEnvironment,
  resolveOfslOutputLayout,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import {
  buildTarPackageJson,
  createGeneratedInventoryFixture,
  setupOfstdReadbackFixture,
} from './buildActiveProfilesHelpers.mjs';

const scriptPath = fileURLToPath(new URL('../../scripts/build/build-active-profiles.mjs', import.meta.url));
const repoRoot = resolve(import.meta.dirname, '../..');
const repositoryVersion = readRepositoryVersion();

test('默认 profile 可由产品配置选择，未传配置时兼容 registry 默认列表', () => {
  assert.deepEqual(parseArgs([]).profiles, DEFAULT_PROFILES);
  assert.deepEqual(parseArgs([], { defaultProfiles: ['crypto', 'ofstd'] }).profiles, ['crypto', 'ofstd']);
});

test('默认 profile 均可由 registry 解析', () => {
  assert.deepEqual(resolveProfiles(DEFAULT_PROFILES).map(({ name }) => name), [...DEFAULT_PROFILES]);
});

test('显式 profile 列表与 release version 按输入顺序解析并去重', () => {
  assert.deepEqual(
    parseArgs(['crypto', '--profile', 'ofstd', '--profile=filesystem', 'crypto', '--release-version', '1.2.3']),
    {
      profiles: ['crypto', 'ofstd', 'filesystem'],
      releaseVersion: '1.2.3',
      help: false,
    },
  );
});

test('npm 在 Windows 上剥离选项名后仍可解析 profile 与 release version', () => {
  assert.deepEqual(parseArgs(['network', '2.6.0']), {
    profiles: ['network'],
    releaseVersion: '2.6.0',
    help: false,
  });
});

test('Network V2 四个显式 profile 以发布构建命令的顺序解析', () => {
  const profiles = parseArgs([
    '--profile', 'network',
    '--profile', 'network_http',
    '--profile', 'network_websocket',
    '--profile', 'network_server',
    '--release-version', '2.8.0',
  ]);
  assert.deepEqual(profiles, {
    profiles: ['network', 'network_http', 'network_websocket', 'network_server'],
    releaseVersion: '2.8.0',
    help: false,
  });
  assert.deepEqual(resolveProfiles(profiles.profiles).map(({ name, moduleNames }) => ({ name, moduleNames })), [
    { name: 'network', moduleNames: ['network_capability', 'network_dns', 'network_tcp', 'network_udp', 'network_cidr'] },
    { name: 'network_http', moduleNames: ['network_http'] },
    { name: 'network_websocket', moduleNames: ['network_websocket'] },
    { name: 'network_server', moduleNames: ['network_server'] },
  ]);
});

test('profile command 依次执行 pack 与 skip-build materialize，且不传播 frozen 参数', () => {
  const commands = buildProfileCommands('ofstd', repositoryVersion, repoRoot, {
    NPM_CONFIG_CACHE: 'C:/user-npm-cache',
    npm_config_cache: 'C:/lower-user-npm-cache',
    Npm_Config_Cache: 'C:/mixed-user-npm-cache',
  });
  assert.deepEqual(commands.map(({ name }) => name), ['pack', 'materialize']);
  for (const command of commands) {
    assert.equal(command.command, process.execPath);
    assert.equal(command.options.shell, false);
    assert.equal(command.options.stdio, 'inherit');
    assert.equal(command.options.env.NPM_CONFIG_CACHE, resolve(repoRoot, 'temp', 'npm-cache'));
    assert.equal(Object.hasOwn(command.options.env, 'npm_config_cache'), false);
    assert.equal(Object.hasOwn(command.options.env, 'Npm_Config_Cache'), false);
    assert.equal(command.args.includes('--include-frozen'), false);
    assert.equal(command.args.includes('--module'), true);
    assert.equal(command.args.includes('ofstd'), true);
    assert.equal(command.args.includes('--release-version'), true);
    assert.equal(command.args.includes(repositoryVersion), true);
    assert.ok(command.args.includes('--output-root'));
    assert.ok(command.args.includes(repoRoot));
    assert.ok(command.args.includes('--mode'));
    assert.ok(command.args.includes('development'));
  }
  assert.deepEqual(commands[1].args.at(-1), '--skip-build');
});

test('profile command 继承显式 release candidate 布局并拒绝产品版本覆盖', () => {
  const outputBaseRoot = resolve(repoRoot, 'temp', 'ofsl-active-profile-layout-test');
  const layout = resolveOfslOutputLayout({
    sourceRoot: repoRoot,
    outputBaseRoot,
    mode: 'release',
    candidateId: 'active-profile-candidate',
  });
  const environment = createOfslOutputLayoutEnvironment(layout, {});
  const commands = buildProfileCommands('crypto', repositoryVersion, repoRoot, environment);

  for (const command of commands) {
    assert.ok(command.args.includes(outputBaseRoot));
    assert.ok(command.args.includes('--mode'));
    assert.ok(command.args.includes('release'));
    assert.ok(command.args.includes('--candidate-id'));
    assert.ok(command.args.includes('active-profile-candidate'));
    assert.equal(JSON.parse(command.options.env.OPENFSN_OFSL_OUTPUT_LAYOUT).candidateId, 'active-profile-candidate');
  }
  assert.throws(
    () => buildProfileCommands('crypto', '1.2.3', repoRoot, environment),
    /与 Source 配置/u,
  );
});

test('active profiles 按顺序运行并输出每个 profile 状态', () => {
  const calls = [];
  const logs = [];
  const result = runActiveProfiles({
    profiles: ['crypto', 'filesystem'],
    releaseVersion: null,
    spawnSyncImpl(command, args, options) {
      calls.push({ command, args, options });
      return { status: 0, error: null };
    },
    validateProfileImpl() {},
    log: (line) => logs.push(line),
  });

  assert.equal(result.exitCode, 0);
  assert.deepEqual(calls.map(({ args }) => ({
    module: args[args.indexOf('--module') + 1],
    skipBuild: args.includes('--skip-build'),
  })), [
    { module: 'crypto', skipBuild: false },
    { module: 'crypto', skipBuild: true },
    { module: 'filesystem', skipBuild: false },
    { module: 'filesystem', skipBuild: true },
  ]);
  assert.match(logs.join('\n'), /crypto.*passed/s);
  assert.match(logs.join('\n'), /filesystem.*passed/s);
  assert.equal(calls.every(({ options }) => options.shell === false), true);
});

test('profile 失败后停止后续构建并报告 skipped', () => {
  const calls = [];
  const logs = [];
  const result = runActiveProfiles({
    profiles: ['crypto', 'filesystem'],
    spawnSyncImpl(command, args, options) {
      calls.push({ command, args, options });
      return { status: 17, error: null };
    },
    log: (line) => logs.push(line),
  });

  assert.equal(result.exitCode, 17);
  assert.equal(calls.length, 1);
  assert.match(logs.join('\n'), /crypto.*failed/s);
  assert.match(logs.join('\n'), /filesystem.*skipped/s);
});

test('子进程成功但 artifact readback 失败时停止后续 profile', () => {
  const logs = [];
  const result = runActiveProfiles({
    profiles: ['crypto', 'filesystem'],
    spawnSyncImpl: () => ({ status: 0, error: null }),
    validateProfileImpl() {
      throw new Error('missing artifacts');
    },
    log: (line) => logs.push(line),
  });
  assert.equal(result.exitCode, 1);
  assert.match(logs.join('\n'), /crypto.*readback.*failed|crypto.*failed.*readback/s);
  assert.match(logs.join('\n'), /filesystem.*skipped/s);
});

test('composition contractUnits 必须存在且不得重复', () => {
  const modules = { crypto: {} };
  assert.throws(
    () => resolveProfiles(['broken'], { modules, sdkCompositions: { broken: { contractUnits: ['crypto', 'missing'] } } }),
    /未知 contractUnit/,
  );
  assert.throws(
    () => resolveProfiles(['broken'], { modules, sdkCompositions: { broken: { contractUnits: ['crypto', 'crypto'] } } }),
    /重复 contractUnit/,
  );
});

test('未知 profile 在真实 CLI 入口 fail-closed', () => {
  const result = spawnSync(process.execPath, [scriptPath, 'unknown-profile'], {
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /unknown profile|未知 profile/i);
});

test('registry profile 解析保留显式顺序', () => {
  assert.deepEqual(resolveProfiles(['ofstd', 'crypto']).map(({ name }) => name), ['ofstd', 'crypto']);
});

test('Network composition profile readback 必须包含 composition 物化标记', (t) => {
  const generatedRoot = createGeneratedInventoryFixture(t, repoRoot, resolveProfiles(['network'])[0].moduleNames);
  const paths = expectedMaterializedPaths({
    moduleNames: ['network_capability', 'network_dns', 'network_tcp', 'network_udp', 'network_cidr'],
    compositionName: 'network',
    generatedRoot,
  });
  assert.ok(paths.includes('compositions/network/cpp/composition.json'));
});

test('OFSTD composition profile readback 不要求 Network composition 物化标记', (t) => {
  const generatedRoot = createGeneratedInventoryFixture(t, repoRoot, resolveProfiles(['ofstd'])[0].moduleNames);
  const ofstdPaths = expectedMaterializedPaths({
    moduleNames: [
      'foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections',
      'time', 'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug', 'text_utils',
    ],
    compositionName: 'ofstd',
    generatedRoot,
  });
  assert.deepEqual(ofstdPaths.filter((path) => path.startsWith('compositions/ofstd/')), [
    'compositions/ofstd/cpp/lib/cmake/OFSL/OFSLConfig.cmake',
    'compositions/ofstd/cpp/lib/cmake/OFSL/OFSLConfigVersion.cmake',
  ], 'OFSTD 组合入口保留正式 CMake 闭包，不得混入 Network 专用 composition 标记');
  assert.equal(ofstdPaths.some((path) => path.endsWith('/composition.json')), false);
});

test('profile readback 必须按 manifest.selection 精确匹配，旧 superset 不能满足当前候选', () => {
  const profile = { name: 'crypto', moduleNames: ['crypto'] };
  assert.doesNotThrow(() => assertProfileManifestSelection({
    modules: ['crypto', 'filesystem'],
    selection: { profile: 'crypto', modules: ['crypto'] },
  }, profile));
  assert.throws(() => assertProfileManifestSelection({
    modules: ['crypto', 'filesystem'],
    selection: { profile: 'crypto', modules: ['crypto', 'filesystem'] },
  }, profile), /selection.*不一致|精确/u);
  assert.throws(() => assertProfileManifestSelection({
    modules: ['crypto'],
  }, profile), /selection/u);
});

test('OFSTD profile readback 在临时 assembly 恢复后读取 generated manifest 权威并保持 NO-GO', async (t) => {
  const {
    fixtureRoot,
    layout,
    profile,
    deliveryRoot,
    generatedPackageRoot,
    metadata,
    stagedPackageRoots,
    deliveryManifest,
    writeStagedManifest,
    writeDeliveryManifest,
    refreshDeliveryRecord,
  } = setupOfstdReadbackFixture(t, repoRoot, repositoryVersion);

  rmSync(resolve(generatedPackageRoot, 'units'), { recursive: true });
  assert.doesNotThrow(() => validateProfileArtifacts(profile, {
    rootDir: repoRoot,
    releaseVersion: repositoryVersion,
    layout,
  }));

  await t.test('省略 releaseVersion 时同名旧 tgz 不能替代当前包', () => {
    const current = resolve(layout.paths.packages, `openfsn-ofstd-${repositoryVersion}.tgz`);
    const stale = resolve(layout.paths.packages, 'openfsn-ofstd-1.0.0.tgz');
    const original = readFileSync(current);
    try {
      rmSync(current);
      writeFileSync(stale, gzipSync(buildTarPackageJson({ name: '@openfsn/ofstd', version: '1.0.0' })));
      assert.throws(() => validateProfileArtifacts(profile, { rootDir: repoRoot, layout }), new RegExp(`缺少 profile NPM package.*${repositoryVersion.replaceAll('.', '\\.')}`, 'u'));
    } finally {
      writeFileSync(current, original);
      rmSync(stale, { force: true });
    }
  });

  await t.test('旧与当前 tgz 并存时只读取当前版本归档', () => {
    const stale = resolve(layout.paths.packages, 'openfsn-ofstd-1.0.0.tgz');
    try {
      writeFileSync(stale, '旧归档不应被读取\n', 'utf8');
      assert.doesNotThrow(() => validateProfileArtifacts(profile, { rootDir: repoRoot, layout }));
    } finally {
      rmSync(stale, { force: true });
    }
  });

  await t.test('套件版本不变，profile 按包计划读取独立版本与归档元数据', () => {
    const config = structuredClone(layout.config);
    const options = config.extensions['openfsn.ofsl'].options;
    const packageVersion = '1.3.0';
    options.packages = { ...options.packages, 'composition:ofstd': { version: packageVersion } };
    const versionLayout = { ...layout, config };
    const artifact = resolve(layout.paths.packages, `openfsn-ofstd-${packageVersion}.tgz`);
    const suiteArtifact = resolve(layout.paths.packages, `openfsn-ofstd-${repositoryVersion}.tgz`);
    const original = readFileSync(suiteArtifact);
    try {
      rmSync(suiteArtifact);
      writeFileSync(artifact, gzipSync(buildTarPackageJson({ name: '@openfsn/ofstd', version: packageVersion })));
      for (const releaseVersion of [null, repositoryVersion]) {
        assert.doesNotThrow(() => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion, layout: versionLayout }));
      }
      const foundationDeliveryRoot = resolve(layout.paths.sdk, 'modules', 'foundation');
      try {
        deliveryManifest.selection.profile = 'foundation';
        writeDeliveryManifest();
        cpSync(deliveryRoot, foundationDeliveryRoot, { recursive: true });
        const unitMetadata = { ...metadata, version: packageVersion, exports: { ...metadata.exports,
          './assets': { types: './Assets.d.ts', default: './Assets.js' } },
        files: [...metadata.files, 'Assets.d.ts', 'Assets.js'] };
        for (const side of ['ts', 'js']) {
          const packageRoot = resolve(foundationDeliveryRoot, 'modules', 'foundation', side);
          const manifest = buildStagedPackageManifest(unitMetadata, side, { unitProjection: true });
          writeFileSync(resolve(packageRoot, 'package.json'), `${JSON.stringify(manifest)}\n`);
          for (const file of ['Assets.d.ts', 'Assets.js']) {
            writeFileSync(resolve(packageRoot, side === 'ts' ? 'dist' : '.', file), 'asset\n');
          }
        }
        assert.doesNotThrow(() => validateProfileArtifacts({ ...profile, name: 'foundation', kind: 'module' }, {
          rootDir: repoRoot, releaseVersion: repositoryVersion, layout: versionLayout,
        }));
      } finally {
        rmSync(foundationDeliveryRoot, { recursive: true, force: true });
        deliveryManifest.selection.profile = profile.name;
        writeDeliveryManifest();
      }
      for (const metadata of [
        { name: '@openfsn/ofstd', version: repositoryVersion },
        { name: '@openfsn/ofsl-crypto', version: '1.3.0' },
      ]) {
        writeFileSync(artifact, gzipSync(buildTarPackageJson(metadata)));
        for (const releaseVersion of [null, repositoryVersion]) {
          assert.throws(() => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion, layout: versionLayout }), /元数据不匹配.*@openfsn\/ofstd@1\.3\.0/u);
        }
      }
      assert.throws(() => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: '1.3.0', layout: versionLayout }), new RegExp(`与 Source 配置 ${repositoryVersion.replaceAll('.', '\\.')} 不一致`, 'u'));
    } finally {
      rmSync(artifact, { force: true });
      writeFileSync(suiteArtifact, original);
    }
  });

  await t.test('staged package delivery record 必须拒绝非法结构、bytes 与 sha256', () => {
    const recordIndex = deliveryManifest.files.findIndex(
      ({ path }) => path === 'modules/foundation/ts/owners/FoundationSupport.js',
    );
    assert.notEqual(recordIndex, -1, '测试夹具必须包含 staged TS support record');
    const original = { ...deliveryManifest.files[recordIndex] };
    try {
      for (const [record, expected] of [
        [null, /record 必须是对象/u],
        [{ ...original, bytes: -1 }, /bytes 非法/u],
        [{ ...original, bytes: Number.MAX_SAFE_INTEGER + 1 }, /bytes 非法/u],
        [{ ...original, sha256: original.sha256.toUpperCase() }, /sha256 非法/u],
      ]) {
        deliveryManifest.files[recordIndex] = record;
        writeDeliveryManifest();
        assert.throws(
          () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
          expected,
        );
      }
    } finally {
      deliveryManifest.files[recordIndex] = original;
      writeDeliveryManifest();
    }
  });

  await t.test('staged TS support 文件同长度内容漂移必须按 sha256 NO-GO', () => {
    const supportPath = resolve(stagedPackageRoots[0], 'owners', 'FoundationSupport.js');
    const original = readFileSync(supportPath);
    const drifted = Buffer.from(original.toString('utf8').replace('true', 'null'), 'utf8');
    assert.equal(drifted.length, original.length, '夹具必须保持相同 bytes，单独证明 sha256 门禁');
    try {
      writeFileSync(supportPath, drifted);
      assert.throws(
        () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
        /sha256|摘要|hash/iu,
      );
    } finally {
      writeFileSync(supportPath, original);
    }
  });

  await t.test('staged JS support 文件长度漂移必须按 bytes NO-GO', () => {
    const supportPath = resolve(stagedPackageRoots[1], 'owners', 'FoundationSupport.js');
    const original = readFileSync(supportPath);
    try {
      writeFileSync(supportPath, Buffer.concat([original, Buffer.from('// drift\n', 'utf8')]));
      assert.throws(
        () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
        /bytes|长度/iu,
      );
    } finally {
      writeFileSync(supportPath, original);
    }
  });

  await t.test('staged foundation 根 Junction 必须 NO-GO', (t) => {
    const stagedPackageRoot = stagedPackageRoots[0];
    const externalFoundationRoot = resolve(fixtureRoot, 'external-staged-foundation');
    cpSync(stagedPackageRoot, externalFoundationRoot, { recursive: true });
    rmSync(stagedPackageRoot, { recursive: true });
    try {
      symlinkSync(externalFoundationRoot, stagedPackageRoot, process.platform === 'win32' ? 'junction' : 'dir');
      assert.throws(
        () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
        /staged|foundation|symlink|junction|普通目录/iu,
      );
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) {
        t.skip(`当前环境无法创建 staged foundation Junction/symlink：${error.code}`);
        return;
      }
      throw error;
    } finally {
      if (existsSync(stagedPackageRoot)) rmSync(stagedPackageRoot);
      assert.equal(
        existsSync(resolve(externalFoundationRoot, 'package.json')),
        true,
        '清理 staged foundation Junction 不得跟随删除外部目标',
      );
      cpSync(externalFoundationRoot, stagedPackageRoot, { recursive: true });
    }
  });

  await t.test('staged TS package.json symlink 必须 NO-GO', (t) => {
    const packagePath = resolve(stagedPackageRoots[0], 'package.json');
    const original = readFileSync(packagePath);
    const externalPackagePath = resolve(fixtureRoot, 'external-staged-ts-package.json');
    writeFileSync(externalPackagePath, original);
    rmSync(packagePath);
    try {
      symlinkSync(externalPackagePath, packagePath, 'file');
      assert.throws(
        () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
        /package\.json|symlink|junction|普通文件/iu,
      );
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) {
        t.skip(`当前环境无法创建 staged TS package.json symlink：${error.code}`);
        return;
      }
      throw error;
    } finally {
      if (existsSync(packagePath)) rmSync(packagePath);
      assert.equal(existsSync(externalPackagePath), true, '清理 staged TS package.json symlink 不得删除外部目标');
      writeFileSync(packagePath, original);
    }
  });

  await t.test('staged package.json symlink 必须 NO-GO', (t) => {
    const packagePath = resolve(stagedPackageRoots[0], 'package.json');
    const original = readFileSync(packagePath);
    const externalPackagePath = resolve(fixtureRoot, 'external-staged-package.json');
    writeFileSync(externalPackagePath, original);
    rmSync(packagePath);
    try {
      symlinkSync(externalPackagePath, packagePath, 'file');
      assert.throws(
        () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
        /package\.json|symlink|junction|普通文件/iu,
      );
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) {
        t.skip(`当前环境无法创建 staged package.json symlink：${error.code}`);
        return;
      }
      throw error;
    } finally {
      if (existsSync(packagePath)) rmSync(packagePath);
      assert.equal(existsSync(externalPackagePath), true, '清理 staged package.json symlink 不得删除外部目标');
      writeFileSync(packagePath, original);
    }
  });

  const shrunkMetadata = {
    ...metadata,
    exports: { '.': metadata.exports['.'] },
    files: ['Foundation.js', 'Foundation.d.ts'],
  };
  for (const root of stagedPackageRoots) {
    writeStagedManifest(root, shrunkMetadata);
    rmSync(resolve(root, 'units'), { recursive: true });
  }
  assert.throws(
    () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
    /manifest (?:drift|bytes|sha256)/u,
  );
  for (const root of stagedPackageRoots) {
    writeStagedManifest(root, metadata);
    const unitEntry = resolve(root, 'units', 'numeric', 'Numeric.js');
    mkdirSync(resolve(unitEntry, '..'), { recursive: true });
    writeFileSync(unitEntry, 'export class Numeric {}\n', 'utf8');
  }

  writeStagedManifest(stagedPackageRoots[1], { ...metadata, version: '2.0.1' });
  assert.throws(
    () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
    /manifest (?:drift|bytes|sha256)/u,
  );
  writeStagedManifest(stagedPackageRoots[1], metadata);

  const reorderedExportConditions = {
    ...metadata,
    exports: {
      ...metadata.exports,
      '.': { import: './Foundation.js', types: './Foundation.d.ts' },
    },
  };
  writeStagedManifest(stagedPackageRoots[0], reorderedExportConditions);
  assert.throws(
    () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
    /manifest (?:drift|bytes|sha256)/u,
  );
  writeStagedManifest(stagedPackageRoots[0], metadata);

  for (const root of stagedPackageRoots) {
    writeStagedManifest(root, { ...metadata, version: '2.0.1' });
  }
  assert.throws(
    () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
    /manifest (?:drift|bytes|sha256)/u,
  );
  for (const root of stagedPackageRoots) {
    writeStagedManifest(root, metadata);
  }

  await t.test('TS/JS 同时缺失入口 import 的非 export support 文件必须 NO-GO', () => {
    const supportPaths = stagedPackageRoots.map((root) => resolve(root, 'owners', 'FoundationSupport.js'));
    try {
      for (const supportPath of supportPaths) rmSync(supportPath);
      assert.throws(
        () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
        /inventory|files drift|FoundationSupport\.js|缺少/iu,
      );
    } finally {
      for (const supportPath of supportPaths) {
        writeFileSync(supportPath, 'export const foundationSupport = true;\n', 'utf8');
      }
    }
  });

  await t.test('export target 的任一父级 Junction 都必须 NO-GO', (t) => {
    const externalRoot = resolve(fixtureRoot, 'external-export');
    mkdirSync(externalRoot);
    writeFileSync(resolve(externalRoot, 'Outside.js'), 'export const outside = true;\n', 'utf8');
    const manifestsWithLinkedExport = {
      ...metadata,
      exports: { ...metadata.exports, './outside': './linked-export/Outside.js' },
    };
    writeFileSync(
      resolve(generatedPackageRoot, 'package.json'),
      `${JSON.stringify(manifestsWithLinkedExport, null, 2)}\n`,
      'utf8',
    );
    for (const root of stagedPackageRoots) {
      writeStagedManifest(root, manifestsWithLinkedExport);
    }
    refreshDeliveryRecord('modules/foundation/ts/package.json');
    refreshDeliveryRecord('modules/foundation/js/package.json');

    const links = stagedPackageRoots.map((root) => resolve(root, 'linked-export'));
    try {
      for (const link of links) {
        symlinkSync(externalRoot, link, process.platform === 'win32' ? 'junction' : 'dir');
      }
      assert.throws(
        () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
        /symlink|junction|普通目录|普通文件/iu,
      );
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) {
        t.skip(`当前环境无法创建目录 Junction/symlink：${error.code}`);
        return;
      }
      throw error;
    } finally {
      for (const link of links) {
        if (existsSync(link)) rmSync(link);
      }
      assert.equal(existsSync(resolve(externalRoot, 'Outside.js')), true, '清理 Junction 不得跟随删除外部目标');
      writeFileSync(resolve(generatedPackageRoot, 'package.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
      for (const root of stagedPackageRoots) {
        writeStagedManifest(root, metadata);
      }
      refreshDeliveryRecord('modules/foundation/ts/package.json');
      refreshDeliveryRecord('modules/foundation/js/package.json');
    }
  });

  await t.test('staged package root 的任一祖先 Junction 都必须 NO-GO', (t) => {
    const foundationRoot = resolve(deliveryRoot, 'modules', 'foundation');
    const externalFoundationRoot = resolve(fixtureRoot, 'external-foundation');
    cpSync(foundationRoot, externalFoundationRoot, { recursive: true });
    rmSync(foundationRoot, { recursive: true });
    try {
      symlinkSync(externalFoundationRoot, foundationRoot, process.platform === 'win32' ? 'junction' : 'dir');
      assert.throws(
        () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
        /symlink|junction|普通目录/iu,
      );
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) {
        t.skip(`当前环境无法创建目录 Junction/symlink：${error.code}`);
        return;
      }
      throw error;
    } finally {
      if (existsSync(foundationRoot)) rmSync(foundationRoot);
      assert.equal(
        existsSync(resolve(externalFoundationRoot, 'ts', 'Foundation.js')),
        true,
        '清理祖先 Junction 不得跟随删除外部目标',
      );
      cpSync(externalFoundationRoot, foundationRoot, { recursive: true });
    }
  });

  rmSync(resolve(deliveryRoot, 'modules', 'foundation', 'ts', 'units', 'numeric', 'Numeric.js'));
  assert.throws(
    () => validateProfileArtifacts(profile, { rootDir: repoRoot, releaseVersion: repositoryVersion, layout }),
    /units\/numeric\/Numeric\.js|缺少 files 路径/u,
  );
});

test('普通模块物化 expected paths 包含当前宿主纯 C ABI 预编译库与 Header-Only 底座头，不含 cpp_sdk_static', (t) => {
  const generatedRoot = createGeneratedInventoryFixture(t, repoRoot, ['filesystem_io']);
  const expectedPath = process.platform === 'win32'
    ? 'modules/filesystem_io/cpp/bin/windows-x64/ofsl_filesystem.dll'
    : process.platform === 'darwin'
      ? `modules/filesystem_io/cpp/bin/${process.arch === 'arm64' ? 'macos-aarch64' : 'macos-x86_64'}/libofsl_filesystem.dylib`
      : process.platform === 'linux'
        ? `modules/filesystem_io/cpp/bin/${process.arch === 'arm64' ? 'linux-aarch64' : 'linux-x64'}/libofsl_filesystem.so`
        : null;
  assert.ok(expectedPath, `当前宿主 ${process.platform}/${process.arch} 必须显式判定，不得静默归入 Linux`);
  const paths = expectedMaterializedPaths({ moduleNames: ['filesystem_io'], generatedRoot });
  assert.ok(paths.includes(expectedPath), `普通模块物化 expected paths 缺少当前宿主纯 C ABI 动态库：${expectedPath}`);
  assert.ok(paths.includes('modules/filesystem_io/cpp/include/ofsn_cpp_sdk_base.hpp'), '普通模块物化 expected paths 缺少 Header-Only C++ SDK 共享底座头');
  assert.equal(paths.some((path) => path.includes('cpp_sdk_static')), false, 'Header-Only 模式不得再物化 cpp_sdk_static');
});

test('readback 必须拒绝目录、空文件和伪造 tgz', () => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'active-profile-readback-test-'));
  try {
    const directory = resolve(sandbox, 'artifact.tgz');
    const empty = resolve(sandbox, 'empty.tgz');
    const fake = resolve(sandbox, 'fake.tgz');
    mkdirSync(directory);
    writeFileSync(empty, '');
    writeFileSync(fake, 'not-a-tgz');
    assert.throws(() => assertRegularNonEmptyFile(directory, 'directory'), /普通文件/);
    assert.throws(() => assertRegularNonEmptyFile(empty, 'empty'), /空文件/);
    assert.throws(() => readNpmPackageMetadata(fake), /tgz|gzip|archive/i);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('tgz readback 必须校验 package name/version，foundation 映射 OFSTD package', () => {
  const sandbox = mkdtempSync(resolve(repoRoot, 'temp', 'active-profile-tgz-test-'));
  try {
    const artifact = resolve(sandbox, 'openfsn-ofstd-1.0.0.tgz');
    writeFileSync(artifact, gzipSync(buildTarPackageJson({ name: '@openfsn/ofstd', version: '1.0.0' })));
    assert.deepEqual(readNpmPackageMetadata(artifact), { name: '@openfsn/ofstd', version: '1.0.0' });
    assert.deepEqual(resolveProfilePackageIdentity({ name: 'foundation', kind: 'module' }, '1.0.0'), {
      name: '@openfsn/ofstd',
      artifactName: 'openfsn-ofstd-1.0.0.tgz',
    });
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('Native readback 使用默认 shared 与显式 both 配置各自完整的纯 C ABI Windows 库集合', () => {
  assert.deepEqual(requiredNativeArtifactPaths('filesystem_io', 'win32'), [
    'build/native/filesystem_io/ofsl_filesystem_io.dll',
    'build/native/filesystem_io/ofsl_filesystem_io.lib',
  ]);
  const library = { id: 'filesystem_io', units: ['filesystem_io'], linkage: 'both' };
  const staticLinkClosure = {
    format: 'ofsl.native-static-link.v1', library: library.id, units: library.units,
    archives: [{ target: 'ofsl_runtime', path: 'dependencies/ofsl_runtime/ofsl_runtime.lib' }],
    systemLibraries: [],
  };
  assert.deepEqual(requiredNativeArtifactPaths('filesystem_io', 'win32', 'x64', { library, staticLinkClosure }), [
    'build/native/filesystem_io/ofsl_filesystem_io.dll',
    'build/native/filesystem_io/ofsl_filesystem_io.lib',
    'build/native/filesystem_io/ofsl_filesystem_io_static.lib',
    'build/native/filesystem_io/ofsl_filesystem_io_static.link.json',
    'build/native/dependencies/ofsl_runtime/ofsl_runtime.lib',
  ]);
  assert.throws(() => requiredNativeArtifactPaths('filesystem_io', 'win32', 'x64', { library }), /真实依赖元数据/u);
});

test('Native readback 对 Android、iOS 和未知宿主 fail-closed', () => {
  for (const platform of ['android', 'ios', 'unknown']) {
    assert.throws(
      () => requiredNativeArtifactPaths('filesystem_io', platform),
      /不支持|unsupported|未知.*平台|platform/i,
      `${platform} 不得静默回落 Linux artifact 命名`,
    );
  }
});
