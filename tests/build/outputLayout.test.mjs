import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import { cleanGenerated } from '../../scripts/clean/clean-generated.mjs';
import { parseCli } from '../../scripts/generator/generate-from-idl.mjs';
import { planArtifacts } from '../../scripts/generator/lib/plan-artifacts.mjs';
import {
  createOfslOutputLayoutBinding,
  createOfslOutputLayoutEnvironment,
  OFSL_OUTPUT_LAYOUT_BINDING_ENV,
  resolveOfslLayoutPath,
  resolveOfslNativeOutputRoots,
  resolveOfslOutputLayout,
  resolveOfslOutputLayoutBinding,
} from '../../scripts/lib/ofsl-output-layout.mjs';
import { createModuleSetBuildPlan } from '../../scripts/cmake/module-set-build-plan.mjs';
import { planNativeGeneratorSteps } from '../../scripts/native/build-module-native.mjs';
import { planWasmGeneratorCheck } from '../../scripts/wasm/build-module-wasm.mjs';
import { resolveCiChildEnvironment } from '../../scripts/ci/ofsl-ci.mjs';
import { preparePackageApiEmitContexts } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveTypeScriptSdkCompilerOptions } from '../../scripts/sdk/build-sdk.mjs';
import { runCiProfile } from '@openfsn/codegen-kit';
import { resolvePackagePaths } from '@openfsn/package-config/package-paths';
import { formatDeliverySlot, formatDirectorySlot } from '@openfsn/package-config/directory-roots';
import { assertOfslBuildPlatformSelection } from '../../scripts/lib/ofslBuildPlatforms.mjs';
import { resolveCodegenKitLayout } from '../../scripts/tooling/pack-codegen-kit.mjs';
import { assertCandidateWritable, CANDIDATE_DIRTY_STATE_ENV } from '../../scripts/build/candidate-dirty-state.mjs';
import { writeBuildReport } from '../../scripts/build/build-all-report.mjs';
import { expectedMaterializedPaths } from '../../scripts/sdk/materialize-delivery-inventory.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import {
  createCandidateDirtyStateFixture,
  createEmptyGeneratedRootFixture,
  withOutputLayoutEnvironment,
} from './outputLayoutHelpers.mjs';

const sourceRoot = resolve(import.meta.dirname, '..', '..');
const outputBaseRoot = resolve(sourceRoot, 'temp', 'ofsl-output-layout-test');
const repositoryVersion = readRepositoryVersion({ sourceRoot });

test('平台优先布局显式隔离 Windows、Linux 和 Web，旧共享 API 保持原解析', () => {
  const config = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot }).config;
  const legacyConfig = structuredClone(config);
  legacyConfig.directories = { source: config.directories.source, output: 'dist', build: 'build',
    generated: 'generated', sdk: 'sdk', libraries: 'lib', packages: '_artifacts' };
  const legacy = resolvePackagePaths(legacyConfig, { sourceRoot, outputBaseRoot });
  assert.equal(legacy.runRoot, resolve(outputBaseRoot, 'dist/development', config.version));
  for (const outputTarget of ['windows-x64', 'linux-x64', 'web']) {
    const { paths } = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget });
    assert.equal(paths.outputTarget, outputTarget);
    assert.equal(paths.runRoot, resolve(outputBaseRoot, 'dist', outputTarget, `dev-${config.version}`));
    assert.equal(paths.build, resolve(outputBaseRoot, 'build'));
    const candidate = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget,
      mode: 'release', candidateId: 'fixture-a' });
    const slot = formatDeliverySlot({ stage: 'candidate', version: config.version, candidateId: 'fixture-a' }, config.directories.output.slots);
    assert.equal(candidate.paths.runRoot, resolve(outputBaseRoot, 'dist', outputTarget, slot));
  }
  for (const outputTarget of ['../outside', 'windows', 'portable/other', 'web-wasm32', 'web-wasm64']) {
    assert.throws(() => resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget }), /target|目标/u);
  }
  const overlapping = structuredClone(config);
  overlapping.directories.build.default = 'dist/windows-x64/releases';
  assert.throws(() => resolvePackagePaths(overlapping, { sourceRoot, outputBaseRoot, outputTarget: 'windows-x64' }),
    (error) => error.diagnostics?.some((item) => item.code === 'CONFIG_PATH_OVERLAP'));
  legacyConfig.directories.build = 'dist/windows-x64/releases';
  assert.ok(resolvePackagePaths(legacyConfig, { sourceRoot, outputBaseRoot }).build);
});

test('平台目标进入子进程绑定并拒绝 CLI 与环境不一致', () => {
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget: 'web' });
  const environment = createOfslOutputLayoutEnvironment(layout, {});
  assert.equal(JSON.parse(environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV]).outputTarget, 'web');
  assert.equal(resolveOfslOutputLayoutBinding({ sourceRoot, environment }).paths.outputTarget, 'web');
  assert.throws(() => resolveOfslOutputLayoutBinding({ sourceRoot, environment,
    args: ['--output-target', 'windows-x64'] }), /CLI.*绑定/u);
  for (const outputTarget of [null, '', 'web-wasm64']) {
    const invalid = { ...JSON.parse(environment[OFSL_OUTPUT_LAYOUT_BINDING_ENV]), outputTarget };
    assert.throws(() => resolveOfslOutputLayoutBinding({ sourceRoot,
      environment: { [OFSL_OUTPUT_LAYOUT_BINDING_ENV]: JSON.stringify(invalid) } }), /目标|target/u);
  }
});

test('独立 codegen-kit 归 portable，显式组合绑定保持目标', () => {
  const portable = resolveCodegenKitLayout({ args: ['--output-root', outputBaseRoot], environment: {} });
  assert.equal(portable.paths.outputTarget, 'portable');
  assert.equal(portable.paths.packages, resolve(outputBaseRoot, 'dist/portable', `dev-${repositoryVersion}`, 'archives'));
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget: 'windows-x64' });
  const combined = resolveCodegenKitLayout({ environment: createOfslOutputLayoutEnvironment(layout, {}) });
  assert.equal(combined.paths.outputTarget, 'windows-x64');
  assert.equal(combined.paths.packages, layout.paths.packages);
});

test('生产入口写入前拒绝跨平台完整交付和 portable 构建', () => {
  const web = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget: 'web' });
  const portable = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget: 'portable' });
  assert.throws(() => assertOfslBuildPlatformSelection(web, { completeDelivery: true }), /目标/u);
  assert.throws(() => assertOfslBuildPlatformSelection(portable, { requiredTargets: ['web'] }), /目标/u);
});

test('生产布局拒绝以既有产物或候选目录作为新的 outputBaseRoot', () => {
  for (const path of ['dist/releases/2.8.3', 'dist/candidates/2.0.0/old',
    'dist/windows-x64/candidates/2.8.3/other/sdk', 'dist/web-wasm32/development/2.8.3',
    'dist/web/rc-2.8.3-1234567890abcdef', 'build/web/2.8.3-wasm-key', 'build/windows-x64/2.8.3/native-key']) {
    const nested = resolve(outputBaseRoot, path);
    assert.throws(() => resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: nested,
      outputTarget: 'windows-x64' }), /产物.*输出根|输出根.*产物/u);
  }
  if (process.platform === 'win32') {
    for (const path of ['dist./releases/2.8.3', 'dist/releases./2.8.3', 'dist /releases/2.8.3']) {
      assert.throws(() => resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: resolve(outputBaseRoot, path),
        outputTarget: 'windows-x64' }), /尾随|输出根/u);
    }
  }
});

test('已物化候选只允许相同 DAG 继续，不同候选报告不会误锁', (t) => {
  const { base, layout, statePath, state } = createCandidateDirtyStateFixture(t, sourceRoot, 'candidate-write-guard-');
  const manifest = resolve(layout.paths.sdk, 'modules/crypto/manifest.json');
  mkdirSync(resolve(manifest, '..'), { recursive: true });
  writeFileSync(manifest, '{}');
  assert.throws(() => assertCandidateWritable(layout, { environment: {} }), /已物化/u);
  mkdirSync(resolve(statePath, '..'), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state));
  const environment = { [CANDIDATE_DIRTY_STATE_ENV]: statePath };
  const final = resolve(base, 'reports/migrations/v2/final-receipt.json');
  mkdirSync(resolve(final, '..'), { recursive: true });
  writeFileSync(final, JSON.stringify({ ...state, candidateId: 'other', status: 'final-green' }));
  assert.doesNotThrow(() => assertCandidateWritable(layout, { environment }));
  writeFileSync(final, JSON.stringify({ ...state, status: 'final-green' }));
  assert.throws(() => assertCandidateWritable(layout, { environment }), /冻结/u);
});

test('候选 report 真实写入口拒绝同根不同目标或候选且保留原字节', async (t) => {
  const { source, base, layout, statePath, state } = createCandidateDirtyStateFixture(t, sourceRoot, 'candidate-report-guard-');
  mkdirSync(resolve(statePath, '..'), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state));
  const previous = process.env[CANDIDATE_DIRTY_STATE_ENV];
  process.env[CANDIDATE_DIRTY_STATE_ENV] = statePath;
  const run = (selected) => writeBuildReport({ status: 'failed', args: { version: repositoryVersion, mode: 'release' },
    stages: [], startedAt: new Date(0), repoRoot: source.sourceRoot, layout: selected });
  try {
    await withOutputLayoutEnvironment(layout, () => run(layout));
    const report = resolve(base, 'reports/build', `build-all-${repositoryVersion}.json`);
    const original = readFileSync(report);
    for (const patch of [{ candidateId: 'fixture-b' }, { outputTarget: 'linux-x64' }]) {
      const other = resolveOfslOutputLayout({ sourceRoot: source.sourceRoot, outputBaseRoot: base, outputTarget: 'windows-x64',
        mode: 'release', candidateId: 'fixture-a', ...patch });
      await withOutputLayoutEnvironment(other, () => assert.throws(() => run(other), /不一致/u));
      assert.deepEqual(readFileSync(report), original);
    }
  } finally {
    if (previous === undefined) delete process.env[CANDIDATE_DIRTY_STATE_ENV];
    else process.env[CANDIDATE_DIRTY_STATE_ENV] = previous;
  }
});

test('独立 Web 和组合 Native 构建的生成器检查绑定相同目标', async () => {
  for (const outputTarget of ['web', 'windows-x64']) {
    const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget });
    await withOutputLayoutEnvironment(layout, () => {
      const generated = parseCli(['--module', 'foundation', '--out-dir', outputBaseRoot,
        '--mode', 'development', '--output-target', outputTarget]);
      const checked = parseCli(planWasmGeneratorCheck({ moduleNames: ['foundation'], layout }).slice(1));
      assert.equal(generated.generatedRoot, layout.paths.generated);
      assert.equal(checked.generatedRoot, generated.generatedRoot);
      if (outputTarget === 'windows-x64') {
        const native = planNativeGeneratorSteps({ moduleNames: ['foundation'], outputBaseRoot,
          mode: 'development', outputTarget });
        assert.equal(parseCli(native[0].slice(1)).generatedRoot, generated.generatedRoot);
      }
    });
  }
});

test('CMake 工作目录按实际目标、版本和候选配置身份隔离', () => {
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget: 'windows-x64',
    mode: 'release', candidateId: 'fixture-a' });
  const options = { root: sourceRoot, outputLayout: layout, lane: 'wasm', actualTarget: 'web',
    modules: ['crypto'], sdkSurfaces: ['Crypto'], generator: 'Ninja', toolchainKey: 'emsdk-a' };
  const first = createModuleSetBuildPlan(options);
  assert.match(first.buildKey, /^wasm-[a-f0-9]{16}$/u);
  assert.equal(first.buildDir, resolve(outputBaseRoot, 'build', 'web', formatDirectorySlot(
    layout.config.directories.build.slot, { version: repositoryVersion, key: first.buildKey })));
  const other = createModuleSetBuildPlan({ ...options, outputLayout: resolveOfslOutputLayout({
    sourceRoot, outputBaseRoot, outputTarget: 'windows-x64', mode: 'release', candidateId: 'fixture-b',
  }) });
  assert.notEqual(first.buildDir, other.buildDir);
  assert.notEqual(first.buildDir, createModuleSetBuildPlan({ ...options, toolchainKey: 'emsdk-b' }).buildDir);
  assert.notEqual(first.buildDir, createModuleSetBuildPlan({ ...options, generator: 'NMake Makefiles' }).buildDir);
});

test('Botan 头文件复制策略不能复用旧链接策略的 CMake 缓存', () => {
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, outputTarget: 'windows-x64' });
  for (const [lane, actualTarget] of [['native', 'windows-x64'], ['wasm', 'web']]) {
    const identity = { sourceRoot, mode: 'development', candidateId: null, outputTarget: 'windows-x64',
      actualTarget, lane, generator: 'Ninja', toolchainKey: null, configurationKey: null,
      toolchainIdentity: null, modules: ['foundation'], sdkSurfaces: ['Foundation'], sdkDependencyModules: [] };
    const oldKey = `${lane}-${createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 16)}`;
    const plan = createModuleSetBuildPlan({ root: sourceRoot, outputLayout: layout, ...identity });
    assert.notEqual(plan.buildKey, oldKey);
  }
});

test('Native 同工具链的不同配置必须隔离 binary 目录', () => {
  const options = {
    root: sourceRoot, buildRoot: resolve(outputBaseRoot, 'build'), lane: 'native',
    modules: ['logger'], sdkSurfaces: ['Logger'], platform: 'win32',
    toolchainKey: 'msvc-14.36.32532',
  };
  const first = createModuleSetBuildPlan({ ...options, configurationKey: 'config-a' });
  const second = createModuleSetBuildPlan({ ...options, configurationKey: 'config-b' });
  assert.notEqual(first.buildDir, second.buildDir, 'CRT、编译器或配置变化不能复用另一配置的binary目录');
  assert.match(relative(options.buildRoot, first.buildDir).replaceAll('\\', '/'), /^cmake\/native-[a-f0-9]{16}$/u);
  assert.equal(createModuleSetBuildPlan({ ...options, configurationKey: 'config-a' }).buildDir, first.buildDir);
});

test('Windows Native release 目录为 CMake compiler-test manifest 保留 MAX_PATH 空间', () => {
  const buildRoot = resolve(sourceRoot, 'temp/b/temp/a/dist/candidates/2.0.0', `ofsl-v2-${'a'.repeat(16)}`, 'build');
  const compilerTestManifest = 'CMakeFiles/CMakeScratch/TryCompile-flsxj4/CMakeFiles/cmTC_efa3c.dir/intermediate.manifest';
  const previousDirectory = resolve(buildRoot, 'cmake/native-msvc-14.44.35207-config-dc23ba7e24a8bc72-set-25a41425881c');
  const previousManifest = resolve(previousDirectory, compilerTestManifest);
  const plan = createModuleSetBuildPlan({
    root: sourceRoot, buildRoot, lane: 'native', platform: 'win32',
    toolchainKey: 'msvc-14.44.35207', configurationKey: 'config-dc23ba7e24a8bc72',
    modules: ['foundation', 'numeric', 'math'], sdkSurfaces: ['Foundation', 'Numeric', 'Math'],
  });
  assert.equal(previousManifest.length - sourceRoot.length, 228,
    'fixture 必须保持原 release 布局与 compiler-test manifest 的相对深度');
  assert.ok(resolve(plan.buildDir, compilerTestManifest).length < previousManifest.length - 32,
    'Windows Native 配置目录必须为 compiler-test manifest 至少缩短 32 个字符');
  const windowsRepositoryRoot = 'D:\\wamp\\www\\openFSN\\OpenFSN-OFSL';
  const manifestRelativeToRoot = relative(sourceRoot, resolve(plan.buildDir, compilerTestManifest));
  assert.ok(windowsRepositoryRoot.length + 1 + manifestRelativeToRoot.length < 260,
    '候选深度下 compiler-test manifest 必须低于 MAX_PATH');
});

test('Windows Native 紧凑目录隔离工具链、配置、模块、surface 与依赖身份', () => {
  for (const modules of [['logger'], ['logger', 'crypto']]) {
    const options = {
      root: sourceRoot, buildRoot: resolve(outputBaseRoot, 'build'), lane: 'native', platform: 'win32',
      modules, sdkSurfaces: modules.map((name) => name === 'logger' ? 'Logger' : 'Crypto'),
      toolchainKey: 'msvc-14.44.35207', configurationKey: 'config-a',
    };
    const original = createModuleSetBuildPlan(options);
    const variants = [
      { toolchainKey: 'msvc-14.36.32532' },
      { configurationKey: 'config-b' },
      { modules: modules.map((name) => name === 'logger' ? 'filesystem' : name) },
      { sdkSurfaces: options.sdkSurfaces.map((name) => name === 'Logger' ? 'Log' : name) },
      { sdkDependencyModules: ['binary'] },
    ];
    if (modules.length > 1) variants.push({ modules: [...modules].reverse(), sdkSurfaces: [...options.sdkSurfaces].reverse() });
    const directories = [original.buildDir, ...variants.map((variant) => createModuleSetBuildPlan({ ...options, ...variant }).buildDir)];
    assert.equal(new Set(directories).size, directories.length, '每种显式构建身份必须使用独立 binary 目录');
    createModuleSetBuildPlan({ ...options, configurationKey: 'config-b' });
    assert.equal(createModuleSetBuildPlan(options).buildDir, original.buildDir, '调用顺序不得改变目录');
  }
});

test('WASM、非 Windows Native 与无配置目录保留既有路径合同', () => {
  const options = { root: sourceRoot, buildRoot: resolve(outputBaseRoot, 'build'), modules: ['logger'], sdkSurfaces: ['Logger'] };
  for (const [variant, directory] of [
    [{ lane: 'wasm', platform: 'win32', generator: 'NMake Makefiles' }, 'wasm-nmake-logger'],
    [{ lane: 'wasm', platform: 'linux' }, 'wasm-linux-logger'],
    [{ lane: 'native', platform: 'win32', toolchainKey: 'msvc-14.44.35207' }, 'native-msvc-14.44.35207-logger'],
    [{ lane: 'native', platform: 'linux', toolchainKey: 'gcc-14', configurationKey: 'config-a' }, 'native-linux-gcc-14-config-a-logger'],
  ]) assert.equal(createModuleSetBuildPlan({ ...options, ...variant }).buildDir, resolve(options.buildRoot, 'cmake', directory));
});

test('Native 配置输出与 canonical 消费入口分离且拒绝越界身份', () => {
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot });
  const first = resolveOfslNativeOutputRoots(layout, { configurationKey: 'config-a' });
  const second = resolveOfslNativeOutputRoots(layout, { configurationKey: 'config-b' });
  assert.equal(first.canonical, resolve(layout.paths.libraries, 'native'));
  assert.equal(first.build, resolve(first.canonical, '.toolchains/config-a'));
  assert.equal(second.canonical, first.canonical);
  assert.notEqual(first.build, second.build);
  assert.deepEqual(resolveOfslNativeOutputRoots(layout), { canonical: first.canonical, build: first.canonical });
  assert.throws(() => resolveOfslNativeOutputRoots(layout, { configurationKey: '../other' }), /configurationKey/u);
});

test('OFSL 布局适配器将 Source 与版本化 development 输出分离', () => {
  const { config, paths, warnings } = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot });

  assert.equal(warnings.length, 0);
  assert.equal(paths.sourceRoot, sourceRoot);
  assert.deepEqual(paths.source, [
    resolve(sourceRoot, 'ofsl/dsl'),
    resolve(sourceRoot, 'cpp'),
  ]);
  assert.equal(paths.mode, 'development');
  assert.equal(paths.runRoot, resolve(outputBaseRoot, 'dist', paths.outputTarget, `dev-${config.version}`));
  const cache = relative(resolve(paths.build, paths.outputTarget), paths.generated).replaceAll('\\', '/');
  assert.ok(cache.startsWith(`${config.version}-`));
  assert.match(cache.slice(config.version.length), /^-g[a-f0-9]{12}\/gen$/u);
  assert.equal(paths.build, resolve(outputBaseRoot, 'build'));
  assert.equal(paths.sdk, resolve(paths.generated, '../sdk'));
  assert.equal(paths.libraries, resolve(paths.generated, '../lib'));
  assert.equal(paths.packages, resolve(paths.runRoot, 'archives'));
});

test('OFSL 布局适配器的 release 模式要求显式 candidateId', () => {
  assert.throws(
    () => resolveOfslOutputLayout({ sourceRoot, outputBaseRoot, mode: 'release' }),
    (error) => error.diagnostics?.some((item) => item.path === 'candidateId'),
  );

  const { paths } = resolveOfslOutputLayout({
    sourceRoot,
    outputBaseRoot,
    mode: 'release',
    candidateId: 'ofsl-layout-candidate-01',
  });

  assert.equal(paths.mode, 'release');
  assert.equal(paths.candidateId, 'ofsl-layout-candidate-01');
  const slot = formatDeliverySlot({ stage: 'candidate', version: paths.version, candidateId: paths.candidateId });
  assert.equal(paths.runRoot, resolve(outputBaseRoot, 'dist', paths.outputTarget, slot));
});

test('不同 candidateId 派生互不覆盖的完整产物根', () => {
  const first = resolveOfslOutputLayout({
    sourceRoot,
    outputBaseRoot,
    mode: 'release',
    candidateId: 'ofsl-layout-candidate-a',
  });
  const second = resolveOfslOutputLayout({
    sourceRoot,
    outputBaseRoot,
    mode: 'release',
    candidateId: 'ofsl-layout-candidate-b',
  });

  for (const category of ['generated', 'sdk', 'libraries', 'packages']) {
    assert.notEqual(first.paths[category], second.paths[category], `${category} 根必须随 candidateId 隔离`);
  }
});

test('OFSL 布局适配器拒绝缺省或相对 Source 与 output base', () => {
  assert.throws(() => resolveOfslOutputLayout({ outputBaseRoot }), /绝对 sourceRoot/u);
  assert.throws(() => resolveOfslOutputLayout({ sourceRoot: '.', outputBaseRoot }), /绝对 sourceRoot/u);
  assert.throws(() => resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: '.' }), /绝对 outputBaseRoot/u);
});

test('OFSL 固定 registry 引用不能接受后静默读取另一组 SSOT', (t) => {
  const sandbox = mkdtempSync(resolve(sourceRoot, 'temp', 'ofsl-layout-registry-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const config = JSON.parse(readFileSync(resolve(sourceRoot, 'openfsn.package.json'), 'utf8'));
  for (const [name, value] of [
    ['moduleRegistry', 'custom/modules.json'],
    ['sdkTargetRegistry', 'custom/sdk-targets.json'],
  ]) {
    config.extensions['openfsn.ofsl'].options[name] = value;
    writeFileSync(resolve(sandbox, 'openfsn.package.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    assert.throws(
      () => resolveOfslOutputLayout({ sourceRoot: sandbox, outputBaseRoot: sandbox }),
      new RegExp(`${name}.*固定`, 'u'),
    );
    config.extensions['openfsn.ofsl'].options[name] = name === 'moduleRegistry'
      ? 'ofsl/registry/modules.json'
      : 'ofsl/registry/sdk-targets.json';
  }
});

test('统一绑定对象贯通 Source、output base、mode、candidate 且拒绝 CLI/env 冲突', () => {
  const args = [
    '--output-root', outputBaseRoot,
    '--mode', 'release',
    '--candidate-id', 'ofsl-layout-bound-candidate',
  ];
  const resolved = resolveOfslOutputLayoutBinding({ sourceRoot, args, environment: {} });
  const environment = {
    OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify(createOfslOutputLayoutBinding(resolved)),
  };
  const inherited = resolveOfslOutputLayoutBinding({ sourceRoot, environment });
  assert.deepEqual(inherited.paths, resolved.paths);
  assert.throws(
    () => resolveOfslOutputLayoutBinding({
      sourceRoot,
      args: ['--output-root', resolve(sourceRoot, 'temp/other-layout')],
      environment,
    }),
    /CLI.*绑定/u,
  );
  assert.throws(
    () => resolveOfslOutputLayoutBinding({
      sourceRoot,
      environment: { OPENFSN_OFSL_OUTPUT_LAYOUT: JSON.stringify({ sourceRoot }) },
    }),
    /绑定对象/u,
  );
});

test('OFSL 既有相对 output-root 参数按显式 SourceRoot 解析', async () => {
  const relativeOutput = 'temp/ofsl-relative-output-layout-test';
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot,
    args: ['--out-dir', relativeOutput],
    environment: {},
  });

  assert.equal(layout.paths.outputBaseRoot, resolve(sourceRoot, relativeOutput));
  assert.equal(layout.paths.runRoot, resolve(sourceRoot, relativeOutput, 'dist', layout.paths.outputTarget, `dev-${repositoryVersion}`));
  await withOutputLayoutEnvironment(layout, () => {
    assert.equal(parseCli(['--out-dir', relativeOutput]).outputRoot, resolve(sourceRoot, relativeOutput));
  });
});

test('full CI 子进程继承唯一的 candidate 布局绑定', () => {
  const args = [
    '--output-root', outputBaseRoot,
    '--mode', 'release',
    '--candidate-id', 'ofsl-layout-ci-candidate',
  ];
  const environment = resolveCiChildEnvironment(args, {});
  const result = runCiProfile({
    profile: 'layout-binding-probe',
    cwd: sourceRoot,
    stdio: 'pipe',
    env: environment,
    stages: [{
      name: 'layout-binding-probe',
      command: process.execPath,
      args: ['-e', 'process.stdout.write(process.env.OPENFSN_OFSL_OUTPUT_LAYOUT ?? "")'],
    }],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(result.results[0].stdout), {
    sourceRoot,
    outputBaseRoot,
    mode: 'release',
    candidateId: 'ofsl-layout-ci-candidate',
    outputTarget: resolveOfslOutputLayout({ sourceRoot, outputBaseRoot }).paths.outputTarget,
  });
});

test('Generator CLI 默认把 dist 分类产物写入配置 generated 根', async () => {
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot });
  await withOutputLayoutEnvironment(layout, () => {
    const cli = parseCli(['--out-dir', outputBaseRoot]);

    assert.equal(cli.outputRoot, outputBaseRoot);
    assert.equal(cli.generatedRoot, layout.paths.generated);
    assert.equal(cli.mode, 'development');

    const [plan] = planArtifacts([['template.ejs', 'dist/cpp/crypto/example.cpp']], cli.outputRoot, [], {
      generatedRoot: cli.generatedRoot,
    });
    assert.equal(plan.outputPath, resolve(cli.generatedRoot, 'cpp/crypto/example.cpp'));
    assert.equal(plan.relativeOutputPath, 'dist/cpp/crypto/example.cpp');
  });
});

test('Generator 候选入口必须显式绑定 release mode 与 candidateId', async () => {
  const developmentLayout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot });
  await withOutputLayoutEnvironment(developmentLayout, () => {
    assert.throws(
      () => parseCli(['--candidate-manifest', '--out-dir', outputBaseRoot]),
      /release.*candidate-id/u,
    );
  });

  const candidateLayout = resolveOfslOutputLayout({
    sourceRoot,
    outputBaseRoot,
    mode: 'release',
    candidateId: 'ofsl-layout-candidate-01',
  });
  await withOutputLayoutEnvironment(candidateLayout, () => {
    const cli = parseCli([
      '--candidate-manifest',
      '--out-dir', outputBaseRoot,
      '--mode', 'release',
      '--candidate-id', 'ofsl-layout-candidate-01',
    ]);
    assert.equal(cli.mode, 'release');
    assert.equal(cli.generatedRoot, candidateLayout.paths.generated);
  });
});

test('现有逻辑路径映射到配置的 generated、build、sdk、lib 与 packages 分类目录', () => {
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot });
  assert.equal(resolveOfslLayoutPath(layout, 'dist/cpp/crypto/a.cpp'), resolve(layout.paths.generated, 'cpp/crypto/a.cpp'));
  assert.equal(resolveOfslLayoutPath(layout, 'dist/cpp_sdk/crypto/Crypto.hpp'), resolve(layout.paths.generated, 'cpp_sdk/crypto/Crypto.hpp'));
  assert.equal(resolveOfslLayoutPath(layout, 'dist/wasm/crypto/crypto.wasm'), resolve(layout.paths.generated, 'wasm/crypto/crypto.wasm'));
  assert.equal(resolveOfslLayoutPath(layout, 'build/native/crypto/ofsl_crypto.dll'), resolve(layout.paths.libraries, 'native/crypto/ofsl_crypto.dll'));
  assert.equal(resolveOfslLayoutPath(layout, 'dist/sdk/modules/crypto'), resolve(layout.paths.sdk, 'modules/crypto'));
  assert.equal(resolveOfslLayoutPath(layout, 'dist/_artifacts/ofsl.tgz'), resolve(layout.paths.packages, 'ofsl.tgz'));
  assert.equal(
    resolveOfslLayoutPath(layout, 'dist/native/win32-x64/build/native/crypto/ofsl_crypto.dll'),
    resolve(layout.paths.libraries, 'native/win32-x64/crypto/ofsl_crypto.dll'),
  );
  assert.equal(
    resolveOfslLayoutPath(layout, 'dist/native/win32-x64/dist/cpp_sdk/crypto/Crypto.cpp'),
    resolve(layout.paths.generated, 'cpp_sdk/win32-x64/crypto/Crypto.cpp'),
  );
  const linuxArchive = resolveOfslLayoutPath(layout, 'dist/native/linux-x64/build/native/crypto/ofsl_crypto.dll');
  const windowsArchive = resolveOfslLayoutPath(layout, 'dist/native/win32-x64/build/native/crypto/ofsl_crypto.dll');
  assert.notEqual(linuxArchive, windowsArchive);
  assert.equal(
    resolveOfslLayoutPath(layout, 'build/native/crypto/ofsl_crypto.dll'),
    resolve(layout.paths.libraries, 'native/crypto/ofsl_crypto.dll'),
  );
  assert.equal(resolveOfslLayoutPath(layout, 'cpp/core/crypto/crypto.cpp'), resolve(sourceRoot, 'cpp/core/crypto/crypto.cpp'));
  assert.equal(resolveOfslLayoutPath(layout, 'cpp/runtime/ofsn_context.h'), resolve(sourceRoot, 'cpp/runtime/ofsn_context.h'));
  const [headerPlan] = planArtifacts([['header.ejs', 'cpp/c_api/ofsn_filesystem.h']], outputBaseRoot, [], {
    generatedRoot: layout.paths.generated,
  });
  assert.equal(resolveOfslLayoutPath(layout, headerPlan.relativeOutputPath), headerPlan.outputPath,
    'C API 生成头读回必须与 Generator 写入路径一致，不能误读 Source 旧头');
  assert.equal(resolveOfslLayoutPath(layout, 'cpp/c_api_extra/source.h'), resolve(sourceRoot, 'cpp/c_api_extra/source.h'));
  assert.throws(() => resolveOfslLayoutPath(layout, 'C:relative.txt'), /logical path|逻辑路径/u);
  assert.throws(
    () => resolveOfslLayoutPath(layout, 'dist/native/windows-x64/build/native/crypto/ofsl_crypto.dll'),
    /native dist/u,
  );
});

test('自定义 output 与分类目录仍接管既有 dist 逻辑键并拒绝未知类别回退源码树', () => {
  const config = JSON.parse(readFileSync(resolve(sourceRoot, 'openfsn.package.json'), 'utf8'));
  Object.assign(config.directories.output, { default: 'custom/output', archives: 'package-files' });
  Object.assign(config.directories.build, { default: 'build-files', generated: 'generated-files',
    sdk: 'sdk-files', libraries: 'library-files' });
  const paths = resolvePackagePaths(config, { sourceRoot, outputBaseRoot, mode: 'development', outputTarget: 'windows-x64' });
  const layout = { config, paths };

  assert.equal(paths.outputRoot, resolve(outputBaseRoot, 'custom/output'));
  assert.equal(paths.runRoot, resolve(paths.outputRoot, 'windows-x64', `dev-${config.version}`));
  assert.equal(paths.packages, resolve(paths.runRoot, 'package-files'));
  assert.equal(paths.generated, resolve(paths.sdk, '../generated-files'));
  assert.equal(paths.libraries, resolve(paths.sdk, '../library-files'));
  assert.ok(paths.sdk.startsWith(resolve(outputBaseRoot, 'build-files', 'windows-x64')));
  assert.equal(resolveOfslLayoutPath(layout, 'dist/ts/crypto/Crypto.js'), resolve(paths.generated, 'ts/crypto/Crypto.js'));
  assert.equal(resolveOfslLayoutPath(layout, 'dist/metadata/permission-catalog/ofstd.json'), resolve(paths.generated, 'metadata/permission-catalog/ofstd.json'));
  assert.equal(resolveOfslLayoutPath(layout, 'dist/sdk/modules/crypto'), resolve(paths.sdk, 'modules/crypto'));
  assert.equal(resolveOfslLayoutPath(layout, 'dist/_artifacts/pkg.tgz'), resolve(paths.packages, 'pkg.tgz'));
  assert.throws(
    () => resolveOfslLayoutPath(layout, 'dist/unknown/crypto/file.txt'),
    /未知.*dist/u,
  );
  assert.notEqual(resolveOfslLayoutPath(layout, 'dist/ts/crypto/Crypto.js'), resolve(sourceRoot, 'dist/ts/crypto/Crypto.js'));
});

test('build:sdk 的 family owner TypeScript 依赖读取当前 configured generated 根', (t) => {
  const sandbox = mkdtempSync(resolve(sourceRoot, 'temp', 'ofsl-layout-sdk-owner-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const generatedRoot = resolve(sandbox, 'generated');
  const consumerRoot = resolve(generatedRoot, 'ts', 'network_dns');
  const ownerEntry = resolve(generatedRoot, 'ts', 'network_capability', 'Network.ts');
  mkdirSync(consumerRoot, { recursive: true });
  mkdirSync(resolve(ownerEntry, '..'), { recursive: true });
  writeFileSync(ownerEntry, 'export class Network {}\n', 'utf8');

  const options = resolveTypeScriptSdkCompilerOptions({
    root: sourceRoot,
    sourceRoot: consumerRoot,
    generatedRoot,
  });

  assert.deepEqual(options, {
    paths: {
      '@openfsn/ofsl-network': [ownerEntry.replaceAll('\\', '/')],
    },
  });
});

test('Package API accessor 复用既有 Generator emit context 且不产生文件', (t) => {
  const sandbox = mkdtempSync(resolve(sourceRoot, 'temp', 'ofsl-layout-api-context-'));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const generatedRoot = resolve(sandbox, 'dist/development/2.0.0/generated');
  const contexts = preparePackageApiEmitContexts(['crypto_primitives'], {
    outputRoot: sandbox,
    generatedRoot,
  });

  assert.equal(contexts.length, 1);
  assert.equal(contexts[0].moduleName, 'crypto_primitives');
  assert.equal(contexts[0].sdkSurface, 'CryptoPrimitives');
  assert.ok(Array.isArray(contexts[0].publicOwnerModels));
  assert.equal(existsSync(generatedRoot), false);
});

test('Native 与 WASM CMake binary 目录绑定当前 layout.build', () => {
  const layout = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot });
  const plan = createModuleSetBuildPlan({
    root: sourceRoot,
    buildRoot: layout.paths.build,
    lane: 'wasm',
    modules: ['crypto'],
    sdkSurfaces: ['Crypto'],
  });
  assert.equal(plan.buildDir.startsWith(layout.paths.build), true);
  assert.equal(plan.buildDir.includes(`${sourceRoot}\\build\\cmake`), false);

  const [generatorArgs] = planNativeGeneratorSteps({
    moduleNames: ['crypto'],
    outputBaseRoot,
    mode: 'development',
  });
  assert.deepEqual(generatorArgs.slice(-4), ['--out-dir', outputBaseRoot, '--mode', 'development']);
});

test('SDK expected-path 默认读取配置派生 generated 根，不回退到 Source/dist', (t) => {
  const { fixtureSourceRoot, generatedRoot } = createEmptyGeneratedRootFixture(t, sourceRoot);

  const options = {
    moduleNames: ['crypto_primitives'],
    rootDir: sourceRoot,
    sourceRoot: fixtureSourceRoot,
    deliverySurface: 'native-cpp',
    packagePlan: loadOfslPackagePlan({ rootDir: sourceRoot }),
  };
  const defaults = expectedMaterializedPaths(options);
  const explicit = expectedMaterializedPaths({ ...options, generatedRoot });

  const ownerHeaderPath = 'modules/crypto_primitives/cpp/include/owners/hash/SHA256.hpp';
  assert.equal(generatedRoot.startsWith(resolve(sourceRoot, 'dist')), false);
  assert.deepEqual(defaults, explicit);
  assert.equal(defaults.includes(ownerHeaderPath), true);
  assert.equal(explicit.includes(ownerHeaderPath), true);
});

test('clean 只删除所选 development 分类目录并保留 sibling 与旧输出', () => {
  const sandbox = mkdtempSync(resolve(sourceRoot, 'temp', 'ofsl-layout-clean-'));
  const { paths } = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sandbox });
  const selected = resolve(paths.generated, 'ts/crypto');
  const sibling = resolve(paths.generated, 'ts/filesystem');
  const packageArtifacts = paths.packages;
  const oldOutput = resolve(sandbox, 'dist/sdk/modules/filesystem');
  try {
    for (const directory of [selected, sibling, packageArtifacts, oldOutput]) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(resolve(directory, 'marker.txt'), 'keep\n', 'utf8');
    }
    const removed = cleanGenerated({
      rootDir: sandbox,
      sourceRoot,
      moduleNames: ['crypto'],
      targets: ['ts'],
    });

    assert.deepEqual(removed, [relative(sandbox, selected).replaceAll('\\', '/')]);
    assert.equal(existsSync(selected), false);
    assert.equal(existsSync(sibling), true);
    assert.equal(existsSync(packageArtifacts), true);
    assert.equal(existsSync(oldOutput), true);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('candidate clean 只接受未消费根且不删除既有candidate', () => {
  const sandbox = mkdtempSync(resolve(sourceRoot, 'temp', 'ofsl-layout-candidate-clean-'));
  const candidateId = 'ofsl-layout-clean-candidate';
  const { paths } = resolveOfslOutputLayout({ sourceRoot, outputBaseRoot: sandbox, mode: 'release', candidateId });
  const preserved = resolve(paths.generated, 'cpp/crypto');
  try {
    assert.deepEqual(cleanGenerated({ rootDir: sandbox, sourceRoot, mode: 'release', candidateId }), []);
    mkdirSync(preserved, { recursive: true });
    writeFileSync(resolve(preserved, 'marker.txt'), 'keep\n', 'utf8');
    assert.throws(
      () => cleanGenerated({ rootDir: sandbox, sourceRoot, mode: 'release', candidateId }),
      /未消费/u,
    );
    assert.equal(existsSync(resolve(preserved, 'marker.txt')), true);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
