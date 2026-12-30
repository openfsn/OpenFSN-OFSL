import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import test from 'node:test';

import { resolveEmitJobs } from '../../scripts/generator/generate-from-idl.mjs';
import { assertValidatedBuildReuse } from '../../scripts/sdk/pack.mjs';
import { tsPackage } from '../../scripts/sdk/sdk-packages.mjs';
import { loadModulesRegistry, resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { assertUnchangedProducerInputs, copyGeneratedActiveProfileInputs, reuseCompiledActiveProfilePackage, sharedCompileFixtureTempRoot } from '../sdk/support/ofstdCompiledFixture.mjs';
import '../sdk/materializePackageApi.test.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const taskTempRoot = sharedCompileFixtureTempRoot;
const requiredProfiles = ['crypto', 'filesystem', 'logger', 'ofstd'];
const expectedOfstdContractUnits = [
  'foundation', 'numeric', 'math', 'binary', 'memory_buffer', 'text_codec', 'collections', 'time',
  'deterministic_random', 'atomic', 'synchronization', 'execution', 'debug', 'text_utils',
];

test('pack 复用接受 active profiles 的官方编译输入，不依赖 materialized SDK 目录', () => {
  mkdirSync(taskTempRoot, { recursive: true });
  const sandbox = mkdtempSync(resolve(taskTempRoot, 'compiled-inputs-'));
  try {
    writeFileSync(resolve(sandbox, 'README.md'), '本夹具通过 OFSL Generator 与唯一 SDK TypeScript 编译步骤生成 active profile 输入；Native/WASM 仅作为 preflight stub。测试结束后删除。\n', 'utf8');
    const registry = loadModulesRegistry({ rootDir: repoRoot });
    const profileNames = registry.activeProfiles;
    for (const profileName of requiredProfiles) {
      assert.ok(profileNames.includes(profileName), `当前 active profile 缺少 ${profileName}`);
    }
    const profileUnits = new Map(profileNames.map((profileName) => [
      profileName,
      registry.sdkCompositions?.[profileName]?.contractUnits ?? [profileName],
    ]));
    const moduleNames = [...new Set([...profileUnits.values()].flat())];

    const developmentRoot = resolve(sandbox, 'development-source');
    const developmentLayout = resolveOfslOutputLayout({
      sourceRoot: repoRoot,
      outputBaseRoot: developmentRoot,
      mode: 'development',
    });
    const jobFailures = [];
    const jobs = resolveEmitJobs({ allModules: true }, jobFailures);
    const selectedJobs = jobs.filter((job) => moduleNames.includes(job.moduleName));
    assert.deepEqual(jobFailures, [], '当前 Generator job 必须可解析');
    assert.deepEqual(selectedJobs.map((job) => job.moduleName).sort(), [...moduleNames].sort());
    const generated = copyGeneratedActiveProfileInputs(developmentLayout, moduleNames);
    assert.deepEqual(generated.failures, [], '官方 Generator 必须成功生成 active profile SDK 输入');
    assert.deepEqual(generated.jobs.map(({ moduleName }) => moduleName).sort(), [...moduleNames].sort());
    assert.ok(generated.totalTemplates > 0, '夹具必须实际渲染 SDK 模板');
    console.log(`[pack 编译输入夹具] Generator jobs=${generated.jobs.length} activeUnits=${moduleNames.length}`);
    assert.deepEqual(profileUnits.get('ofstd'), expectedOfstdContractUnits,
      'OFSTD 组合必须与 modules.json 的 14 个 contract unit 精确一致，包含 debug 与 text_utils');

    const developmentPackages = new Map();
    for (const moduleName of moduleNames) {
      const pkg = tsPackage(moduleName, {
        rootDir: repoRoot,
        registryRoot: repoRoot,
        generatedRoot: developmentLayout.paths.generated,
      });
      if (moduleName === moduleNames[0]) assertInvalidCompiledReuseInputs(moduleName, pkg, developmentLayout, sandbox);
      const sourcePath = resolve(pkg.dir, pkg.tsEntry);
      const sourceTime = new Date('2000-01-01T00:00:00.000Z');
      utimesSync(sourcePath, sourceTime, sourceTime);
      const sourceMtimeMs = statSync(sourcePath).mtimeMs;
      reuseCompiledActiveProfilePackage(moduleName, pkg.dir);
      assert.equal(statSync(sourcePath).mtimeMs, sourceMtimeMs, `${moduleName} 复用编译结果不得回写未改变的 TypeScript 输入`);
      developmentPackages.set(moduleName, pkg);
      for (const extension of ['.js', '.d.ts']) {
        const outputPath = resolve(pkg.dir, pkg.tsEntry.replace(/\.ts$/u, extension));
        assert.equal(statSync(outputPath).isFile(), true, `${moduleName} ${extension} 必须是普通文件`);
        assert.ok(statSync(outputPath).size > 0, `${moduleName} ${extension} 必须非空`);
      }
    }

    const releaseRoot = resolve(sandbox, 'release-source');
    const releaseLayout = resolveOfslOutputLayout({
      sourceRoot: repoRoot,
      outputBaseRoot: releaseRoot,
      mode: 'release',
      candidateId: 'pack-reuse-tests-20261012',
    });
    const releasePackages = new Map();
    for (const moduleName of moduleNames) {
      const pkg = tsPackage(moduleName, {
        rootDir: repoRoot,
        registryRoot: repoRoot,
        generatedRoot: releaseLayout.paths.generated,
      });
      mkdirSync(dirname(pkg.dir), { recursive: true });
      cpSync(developmentPackages.get(moduleName).dir, pkg.dir, { recursive: true });
      releasePackages.set(moduleName, pkg);
    }

    for (const layout of [developmentLayout, releaseLayout]) {
      addNativeAndWasmPreflightStubs(layout, moduleNames);
      for (const moduleName of moduleNames) {
        assert.equal(existsSync(resolve(layout.paths.sdk, 'modules', moduleName)), false, `${moduleName} 不应依赖 pack 后 materialized SDK`);
      }
      assert.equal(existsSync(resolve(layout.paths.sdk, 'modules', 'ofstd')), false, 'OFSTD 组合门面应由 pack 内装配');
      for (const profileName of profileNames) {
        const units = profileUnits.get(profileName);
        assert.doesNotThrow(() => assertValidatedBuildReuse({
          moduleNames: units,
          compositionName: registry.sdkCompositions?.[profileName] ? profileName : null,
          environment: { OPENFSN_VALIDATED_BUILD_PROFILES: profileName },
          rootDir: repoRoot,
          outputBaseRoot: layout.paths.outputBaseRoot,
          layout,
        }), `${layout.paths.mode}/${profileName} 必须复用对应的已编译输入`);
      }
    }

    const releaseCrypto = releasePackages.get('crypto_primitives');
    const releaseCryptoInput = {
      moduleNames: ['crypto_primitives'],
      rootDir: repoRoot,
      outputBaseRoot: releaseRoot,
      layout: releaseLayout,
    };
    assert.throws(
      () => assertValidatedBuildReuse({ ...releaseCryptoInput, environment: {} }),
      /尚未在同一 build:all DAG 验证/u,
      '未验证 profile 必须拒绝',
    );

    const nativePath = resolve(releaseLayout.paths.libraries, 'native', 'crypto_primitives');
    rmSync(nativePath, { recursive: true, force: true });
    try {
      assert.throws(
        () => assertValidatedBuildReuse({
          ...releaseCryptoInput,
          environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto_primitives' },
        }),
        /缺少已验证产物/u,
        '缺少 Native 产物必须拒绝',
      );
    } finally {
      mkdirSync(nativePath, { recursive: true });
    }

    const cryptoBinaryUnit = resolveModuleBinaryUnit('crypto_primitives', { registry });
    const releaseWasmPath = resolve(releaseLayout.paths.generated, 'wasm', cryptoBinaryUnit, `${cryptoBinaryUnit}.wasm`);
    rmSync(releaseWasmPath, { force: true });
    try {
      assert.throws(
        () => assertValidatedBuildReuse({
          ...releaseCryptoInput,
          environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto_primitives' },
        }),
        /缺少已验证产物/u,
        '缺少 WASM 产物必须拒绝',
      );
    } finally {
      writeFileSync(releaseWasmPath, 'wasm preflight fixture\n', 'utf8');
    }

    const releaseCryptoEntryJs = resolve(releaseCrypto.dir, releaseCrypto.tsEntry.replace(/\.ts$/u, '.js'));
    withMissingFile(releaseCryptoEntryJs, () => assert.throws(
      () => assertValidatedBuildReuse({
        ...releaseCryptoInput,
        environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto_primitives' },
      }),
      /\.js/u,
      '缺少 SDK 编译入口 JavaScript 必须拒绝',
    ));
    const releaseCryptoEntryDts = resolve(releaseCrypto.dir, releaseCrypto.tsEntry.replace(/\.ts$/u, '.d.ts'));
    withMissingFile(releaseCryptoEntryDts, () => assert.throws(
      () => assertValidatedBuildReuse({
        ...releaseCryptoInput,
        environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto_primitives' },
      }),
      /\.d\.ts/u,
      '缺少 SDK 编译入口声明必须拒绝',
    ));

    const sidecarSource = listTypeScriptSources(releaseCrypto.dir)
      .find((path) => path !== resolve(releaseCrypto.dir, releaseCrypto.tsEntry));
    assert.ok(sidecarSource, 'crypto_primitives SDK 必须包含至少一个入口之外的实际 TypeScript 编译输入');
    const sidecarJs = sidecarSource.replace(/\.ts$/u, '.js');
    const sidecarDts = sidecarSource.replace(/\.ts$/u, '.d.ts');
    withMissingFile(sidecarDts, () => assert.throws(
      () => assertValidatedBuildReuse({
        ...releaseCryptoInput,
        environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto_primitives' },
      }),
      /\.d\.ts/u,
      '入口齐全时，附属 TypeScript 输入缺声明仍必须拒绝',
    ));
    for (const outputPath of [sidecarJs, sidecarDts]) {
      withDirectoryInsteadOfFile(outputPath, () => assert.throws(
        () => assertValidatedBuildReuse({
          ...releaseCryptoInput,
          environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto_primitives' },
        }),
        new RegExp(outputPath.endsWith('.d.ts') ? '\\.d\\.ts' : '\\.js', 'u'),
        '入口之外的 TypeScript 编译输入缺少普通文件输出时必须拒绝',
      ));
    }

    const ofstdUnits = profileUnits.get('ofstd');
    const lastOfstdUnit = ofstdUnits.at(-1);
    const lastOfstdPackage = releasePackages.get(lastOfstdUnit);
    const lastOfstdJs = resolve(lastOfstdPackage.dir, lastOfstdPackage.tsEntry.replace(/\.ts$/u, '.js'));
    withMissingFile(lastOfstdJs, () => assert.throws(
      () => assertValidatedBuildReuse({
        moduleNames: ofstdUnits,
        compositionName: 'ofstd',
        environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'ofstd' },
        rootDir: repoRoot,
        outputBaseRoot: releaseRoot,
        layout: releaseLayout,
      }),
      new RegExp(lastOfstdUnit, 'u'),
      'OFSTD preflight 必须检查 registry 中最后一个 contract unit',
    ));

    const wrongCandidateLayout = resolveOfslOutputLayout({
      sourceRoot: repoRoot,
      outputBaseRoot: releaseRoot,
      mode: 'release',
      candidateId: 'different-candidate-20261012',
    });
    addNativeAndWasmPreflightStubs(wrongCandidateLayout, ['crypto_primitives']);
    assert.throws(() => assertValidatedBuildReuse({
      moduleNames: ['crypto_primitives'],
      environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto_primitives' },
      rootDir: repoRoot,
      outputBaseRoot: releaseRoot,
      layout: wrongCandidateLayout,
    }), /crypto_primitives|CryptoPrimitives/u, '其它 output/candidate 下的编译输入不得冒充当前候选');

    const wrongOutputRoot = resolve(sandbox, 'different-output');
    const wrongOutputLayout = resolveOfslOutputLayout({
      sourceRoot: repoRoot,
      outputBaseRoot: wrongOutputRoot,
      mode: 'release',
      candidateId: 'pack-reuse-tests-20261012',
    });
    addNativeAndWasmPreflightStubs(wrongOutputLayout, ['crypto_primitives']);
    assert.throws(() => assertValidatedBuildReuse({
      moduleNames: ['crypto_primitives'],
      environment: { OPENFSN_VALIDATED_BUILD_PROFILES: 'crypto_primitives' },
      rootDir: repoRoot,
      outputBaseRoot: wrongOutputRoot,
      layout: wrongOutputLayout,
    }), /crypto_primitives|CryptoPrimitives/u, '其它 outputRoot 下的编译输入不得冒充当前输出');
  } finally {
    assert.equal(relative(taskTempRoot, sandbox).startsWith('..'), false, '夹具必须位于任务 temp 子目录');
    rmSync(sandbox, { recursive: true, force: true });
  }
});

function assertInvalidCompiledReuseInputs(moduleName, pkg, layout, sandbox) {
  const sourcePath = resolve(pkg.dir, pkg.tsEntry);
  const original = readFileSync(sourcePath);
  writeFileSync(sourcePath, Buffer.concat([original, Buffer.from('\n// 本用例注入输入变化，禁止复用旧编译结果。\n')]));
  try {
    assert.throws(() => reuseCompiledActiveProfilePackage(moduleName, pkg.dir), /编译前全部输入字节/u);
    assert.equal(existsSync(sourcePath.replace(/\.ts$/u, '.js')), false, '输入变化被拒绝时不得复制编译输出');
  } finally {
    writeFileSync(sourcePath, original);
  }
  const previous = process.env.OPENFSN_TYPESCRIPT_VERSION;
  process.env.OPENFSN_TYPESCRIPT_VERSION = 'fixture-changed-tool-version';
  try {
    assert.throws(() => copyGeneratedActiveProfileInputs(layout, ['crypto_primitives']), /编译工具环境已改变/u);
    assert.equal(existsSync(sourcePath.replace(/\.ts$/u, '.js')), false, '工具环境变化被拒绝时不得复制编译输出');
  } finally {
    if (previous === undefined) delete process.env.OPENFSN_TYPESCRIPT_VERSION;
    else process.env.OPENFSN_TYPESCRIPT_VERSION = previous;
  }
  const producerPath = resolve(sandbox, 'source-input-template.ejs');
  writeFileSync(producerPath, '当前 Source 模板\n');
  const inputs = new Map([[producerPath, readFileSync(producerPath)]]);
  assert.doesNotThrow(() => assertUnchangedProducerInputs(inputs));
  writeFileSync(producerPath, '已经改变的 Source 模板\n');
  assert.throws(() => assertUnchangedProducerInputs(inputs), /Source 输入已改变/u);
}

function addNativeAndWasmPreflightStubs(layout, moduleNames) {
  const registry = loadModulesRegistry({ rootDir: repoRoot });
  for (const moduleName of moduleNames) {
    mkdirSync(resolve(layout.paths.libraries, 'native', moduleName), { recursive: true });
    const binaryUnit = resolveModuleBinaryUnit(moduleName, { registry });
    const wasmPath = resolve(layout.paths.generated, 'wasm', binaryUnit, `${binaryUnit}.wasm`);
    mkdirSync(dirname(wasmPath), { recursive: true });
    writeFileSync(wasmPath, 'wasm preflight fixture\n', 'utf8');
  }
}

function listTypeScriptSources(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') return [];
      return listTypeScriptSources(entryPath);
    }
    return entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')
      ? [entryPath]
      : [];
  });
}

function withMissingFile(path, callback) {
  const contents = readFileSync(path);
  rmSync(path);
  try {
    callback();
  } finally {
    writeFileSync(path, contents);
  }
}

function withDirectoryInsteadOfFile(path, callback) {
  const contents = readFileSync(path);
  rmSync(path);
  mkdirSync(path);
  try {
    callback();
  } finally {
    rmSync(path, { recursive: true, force: true });
    writeFileSync(path, contents);
  }
}
