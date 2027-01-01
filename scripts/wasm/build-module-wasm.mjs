#!/usr/bin/env node
// 模块 WASM 主构建包装器（参数化）：`--module <m>` 驱动 CMake-first 校验、配置与构建。
// 单一职责：读 modules.json 校验模块、校验已物化输入、展开 target 名并调用根级 CMake；crypto 薄包装见 build-crypto-wasm.mjs。
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createBuildPhaseTiming } from '../build/build-phase-timing.mjs';
import { fileURLToPath } from 'node:url';
import { createModuleSetBuildPlan } from '../cmake/module-set-build-plan.mjs';
import { resolveCmakeTools, resolveEmscriptenToolchain } from '../cmake/resolve-cmake-tools.mjs';
import {
  listUnitsByBinaryUnit,
  resolveModuleBinaryUnit,
  resolveModuleProfile,
  resolveModuleSdkDependencyUnits,
} from '../generator/load-sdk-targets.mjs';
import { resolveNativeTools } from '../native/resolve-native-tools.mjs';
import { runWithVcvars } from '../native/run-with-vcvars.mjs';
import { resolveWasmBuildCommandTimeout, WASM_BUILD_COMMAND_TIMEOUT_MS } from './wasm-build-timeout.mjs';
import { wasmArtifactReceiptPath, writeWasmArtifactReceipt } from './wasm-artifact-freshness.mjs';
import { normalizeWasmGlueFile } from './normalize-wasm-text.mjs';
import { resolveOfslOutputLayoutBinding } from '../lib/ofsl-output-layout.mjs';
import { assertOfslBuildPlatformSelection } from '../lib/ofslBuildPlatforms.mjs';
import { validateMaterializationRoots } from '../fs/materialization-roots.mjs';
import { assertOwnedDirectoryTree, assertOwnedPath } from '../fs/assert-owned-path.mjs';
import { createPreferredEmscriptenEnvironment } from '../build/ofslBuildToolEnvironment.mjs';
import { assertCandidateWritable, ensureOrdinaryCandidateOwner } from '../build/candidate-dirty-state.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

export function main({
  args = process.argv.slice(2),
  environment = process.env,
  timing = createBuildPhaseTiming({ lane: 'wasm' }),
  runNodeStep = runNode,
  runStep = runBuildStep,
} = {}) {
  const options = parseOptions(args);
  if (options.testFixture !== null) {
    buildDeferredCallbackTestFixture({ args, environment, timing, runStep });
    return;
  }
  const { moduleNames: requestedModuleNames, force, databaseOpfsValidation, filesystemOpfs, skipGenerate } = options;
  const expandedModuleSet = new Set();
  for (const requestedName of requestedModuleNames) {
    const binaryUnit = resolveModuleBinaryUnit(requestedName);
    const members = listUnitsByBinaryUnit(binaryUnit);
    if (members.length > 1) {
      for (const member of members) expandedModuleSet.add(member);
    } else {
      expandedModuleSet.add(requestedName);
    }
  }
  const moduleNames = [...expandedModuleSet];
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot: root,
    args,
    environment,
    defaultOutputTarget: 'web',
  });
  assertOfslBuildPlatformSelection(layout, { requiredTargets: ['web'] });
  assertCandidateWritable(layout, { environment });
  const { outputBaseRoot, mode, candidateId } = layout.paths;
  if (databaseOpfsValidation) {
    const relation = relative(resolve(root, 'temp'), outputBaseRoot);
    if (moduleNames.length !== 1 || moduleNames[0] !== 'database' || mode !== 'development'
        || candidateId || !relation || relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
      throw new Error('database OPFS 验证仅允许单模块、development 和本仓 temp 内独立输出根');
    }
    validateMaterializationRoots(outputBaseRoot, root);
    const wasmOutputDir = resolve(layout.paths.generated, 'wasm', 'database');
    const marker = resolve(outputBaseRoot, '.ofsl-database-opfs-validation.json');
    assertOwnedPath({ baseRoot: outputBaseRoot, target: marker, label: 'database OPFS 验证标记' });
    assertOwnedDirectoryTree({ baseRoot: outputBaseRoot, target: wasmOutputDir, label: 'database OPFS 验证输出' });
    if (existsSync(wasmArtifactReceiptPath('database', root, { generatedRoot: layout.paths.generated }))) {
      throw new Error('验证输出根存在普通 WASM receipt，拒绝覆盖');
    }
    if (!existsSync(marker) && ['database.js', 'database.wasm'].some((name) => existsSync(resolve(wasmOutputDir, name)))) {
      throw new Error('未标记的 database WASM 输出不得被验证构建覆盖');
    }
    const markerText = '{"kind":"ofsl-database-opfs-validation","version":1}\n';
    if (existsSync(marker) && readFileSync(marker, 'utf8') !== markerText) {
      throw new Error('database OPFS 验证标记不匹配');
    }
    if (!existsSync(marker)) writeFileSync(marker, markerText, { encoding: 'utf8', flag: 'wx' });
  }
  const failures = [];
  const profiles = moduleNames.map((moduleName) => resolveModuleProfile(moduleName, failures));
  if (failures.length > 0) {
    throw new Error(failures.join('\n'));
  }
  for (const [index, profile] of profiles.entries()) {
    if (!profile?.build?.wasm) {
      throw new Error(`modules.${moduleNames[index]}.build.wasm is not configured`);
    }
  }

  const binaryUnits = moduleNames.map((moduleName) => resolveModuleBinaryUnit(moduleName));
  const uniqueBinaryUnits = [...new Set(binaryUnits)];
  if (filesystemOpfs && !uniqueBinaryUnits.includes('ofsl_filesystem')) {
    throw new Error('--filesystem-opfs 仅支持包含 ofsl_filesystem 二进制单元的模块');
  }
  let sdkDependencyModules;
  const wasmOutputModules = new Set(['foundation', ...uniqueBinaryUnits]);
  const assertWasmOutputOwnership = () => {
    for (const moduleName of wasmOutputModules) {
      assertOwnedDirectoryTree({ baseRoot: outputBaseRoot, target: resolve(layout.paths.generated, 'wasm', moduleName),
        label: `WASM ${moduleName} 输出目录` });
    }
  };
  const checkGeneratedModuleInputs = () => {
    // 统一预构建已完成同批生成的场景跳过重复 --check 子进程，单模块默认路径保持校验。
    if (skipGenerate) return;
    timing.run('check', () => verifyGeneratedModuleInputs({ moduleNames, sdkDependencyModules, layout }, runNodeStep));
  };
  if (mode === 'development') {
    sdkDependencyModules = resolveModuleSdkDependencyUnits(moduleNames);
    assertWasmOutputOwnership();
    checkGeneratedModuleInputs();
  }

  const { cmakeTools, emsdk, nativeTools, generator, toolchainIdentity } = timing.run('tools', () => {
    const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
    const preferred = createPreferredEmscriptenEnvironment({ root,
      sourceRepoRoot: process.env.OPENFSN_SOURCE_REPO_ROOT ?? root,
      ...(process.env.OPENFSN_MANAGED_TOOLS_ROOT ? { managedToolsRoot: process.env.OPENFSN_MANAGED_TOOLS_ROOT } : {}),
      environment: process.env });
    const emsdk = resolveEmscriptenToolchain({ env: preferred.env });
    const nativeTools = process.platform === 'win32' ? resolveNativeTools({ allowMissing: true, activeOnly: true }) : null;
    const generator = selectWasmGenerator(cmakeTools);
    return { cmakeTools, emsdk, nativeTools, generator, toolchainIdentity: {
      ...preferred.toolchain, cmake: cmakeTools.cmake, ninja: cmakeTools.ninja,
      flags: Object.fromEntries(['CFLAGS', 'CXXFLAGS', 'LDFLAGS', 'EMCC_CFLAGS'].map((key) => [key, process.env[key] ?? ''])),
    } };
  });
  if (mode !== 'development') sdkDependencyModules = resolveModuleSdkDependencyUnits(moduleNames);
  const buildPlan = createModuleSetBuildPlan({
    root,
    buildRoot: layout.paths.build,
    lane: 'wasm',
    modules: moduleNames,
    binaryUnits,
    sdkSurfaces: profiles.map((profile) => profile.sdkSurface),
    sdkDependencyModules,
    generator,
    outputLayout: layout,
    actualTarget: 'web',
    toolchainIdentity: {
      ...toolchainIdentity,
      ...(databaseOpfsValidation ? { databaseOpfsValidation: true } : {}),
      ...(filesystemOpfs ? { filesystemOpfs: true } : {}),
    },
  });
  const wasmBuildDir = buildPlan.buildDir;
  assertOwnedDirectoryTree({ baseRoot: outputBaseRoot, target: wasmBuildDir, label: 'WASM CMake 工作目录' });
  if (mode !== 'development') assertWasmOutputOwnership();
  ensureOrdinaryCandidateOwner(layout, { environment });
  if (mode !== 'development') checkGeneratedModuleInputs();
  const sqliteWasmInputs = moduleNames.includes('database')
    ? timing.run('sqlite-opfs', () => prepareOfficialSqliteWasmInputs({ outputBaseRoot, wasmBuildDir, emsdk, nativeTools }))
    : null;
  timing.run('configure', () => {
    configureWasm({
      cmakeTools,
      emsdk,
      nativeTools,
      generator,
      wasmBuildDir,
      moduleNames,
      sdkSurfaces: profiles.map((profile) => profile.sdkSurface),
      cmakeArguments: buildPlan.cmakeArguments,
      generatedRoot: layout.paths.generated,
      nativeOutputRoot: resolve(layout.paths.libraries, 'native'),
      outputBaseRoot,
      mode,
      candidateId,
      outputTarget: layout.paths.outputTarget,
      databaseOpfsValidation,
      filesystemOpfs,
      sqliteWasmInputs,
    });
  });
  timing.run('build', () => {
    buildWasm({
      cmakeTools,
      emsdk,
      nativeTools,
      generator,
      wasmBuildDir,
      moduleNames: uniqueBinaryUnits,
      force,
    }, runStep);
  });

  timing.run('materialize', () => {
    for (const binaryUnit of uniqueBinaryUnits) {
      const wasmOutputDir = resolve(layout.paths.generated, 'wasm', binaryUnit);
      mkdirSync(wasmOutputDir, { recursive: true });
      writeFileSync(resolve(wasmOutputDir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`, 'utf8');
      const isOpfsVariant = filesystemOpfs && binaryUnit === 'ofsl_filesystem';
      const artifactStem = isOpfsVariant ? `${binaryUnit}_opfs` : binaryUnit;
      const outputJs = resolve(wasmOutputDir, `${artifactStem}.js`);
      const outputWasm = resolve(wasmOutputDir, `${artifactStem}.wasm`);
      if (!existsSync(outputJs) || !existsSync(outputWasm)) {
        throw new Error(`Expected ${outputJs} and ${outputWasm} to be produced`);
      }
      normalizeWasmGlueFile(outputJs);
      if (!databaseOpfsValidation && !isOpfsVariant) writeWasmArtifactReceipt(binaryUnit, root, { generatedRoot: layout.paths.generated });
      console.log(`built ${toRepoPath(outputJs)}`);
      console.log(`built ${toRepoPath(outputWasm)}`);
    }
  });
}

function parseOptions(argv) {
  let moduleNames = null;
  let force = false;
  let databaseOpfsValidation = false;
  let filesystemOpfs = false;
  let skipGenerate = false;
  let testFixture = null;
  const layoutOptions = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--module') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--module requires a module name');
      }
      if (moduleNames !== null) throw new Error('--module 与 --modules 不能同时使用');
      moduleNames = [value];
      index += 1;
    } else if (argv[index] === '--modules') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--modules requires comma-separated module names');
      if (moduleNames !== null) throw new Error('--module 与 --modules 不能同时使用');
      moduleNames = value.split(',').filter(Boolean);
      index += 1;
    } else if (argv[index] === '--force') {
      force = true;
    } else if (argv[index] === '--database-opfs-validation') {
      if (databaseOpfsValidation) throw new Error('--database-opfs-validation 只能指定一次');
      databaseOpfsValidation = true;
    } else if (argv[index] === '--filesystem-opfs') {
      if (filesystemOpfs) throw new Error('--filesystem-opfs 只能指定一次');
      filesystemOpfs = true;
    } else if (argv[index] === '--skip-generate') {
      if (skipGenerate) throw new Error('--skip-generate 只能指定一次');
      skipGenerate = true;
    } else if (argv[index] === '--test-fixture') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--test-fixture 需要固定的测试夹具名称');
      if (testFixture !== null) throw new Error('--test-fixture 只能指定一次');
      if (value !== 'deferred-callback') throw new Error(`不支持的 WASM 测试夹具：${value}`);
      testFixture = value;
      index += 1;
    } else if (['--output-root', '--mode', '--candidate-id', '--output-target'].includes(argv[index])) {
      const option = argv[index];
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${option} 需要值`);
      if (layoutOptions.has(option)) throw new Error(`${option} 只能指定一次`);
      layoutOptions.set(option, value);
      index += 1;
    } else {
      throw new Error(`unsupported WASM build option ${argv[index]}`);
    }
  }
  if (testFixture !== null
      && (moduleNames !== null || force || databaseOpfsValidation || filesystemOpfs || skipGenerate
        || !layoutOptions.has('--output-root') || layoutOptions.has('--candidate-id'))) {
    throw new Error('--test-fixture deferred-callback 仅允许独立 --output-root development web 构建');
  }
  const outputBaseRoot = resolve(root, layoutOptions.get('--output-root') ?? '.');
  validateMaterializationRoots(outputBaseRoot, root);
  return {
    moduleNames: moduleNames ?? ['crypto'],
    force,
    databaseOpfsValidation,
    filesystemOpfs,
    skipGenerate,
    outputBaseRoot,
    mode: layoutOptions.get('--mode'),
    candidateId: layoutOptions.get('--candidate-id'),
    testFixture,
  };
}

function buildDeferredCallbackTestFixture({ args, environment, timing, runStep }) {
  const layout = resolveOfslOutputLayoutBinding({
    sourceRoot: root,
    args,
    environment,
    defaultOutputTarget: 'web',
  });
  assertOfslBuildPlatformSelection(layout, { requiredTargets: ['web'] });
  if (layout.paths.mode !== 'development' || layout.paths.candidateId) {
    throw new Error('--test-fixture deferred-callback 仅允许 development 模式');
  }
  const tempRoot = resolve(root, 'temp');
  const relation = relative(tempRoot, layout.paths.outputBaseRoot);
  if (!relation || relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error('--test-fixture deferred-callback 输出根必须是本仓 temp 内的独立目录');
  }
  validateMaterializationRoots(layout.paths.outputBaseRoot, root);

  const fixtureRoot = resolve(root, 'tests', 'generator', 'fixtures', 'deferred-callback');
  const generatedRoot = resolve(layout.paths.outputBaseRoot, 'generated');
  const buildRoot = resolve(layout.paths.outputBaseRoot, 'build', 'wasm', 'deferred-callback');
  const generatedCAbi = resolve(generatedRoot, 'cpp', 'language', 'language_c_api.cpp');
  const generatedCHeader = resolve(layout.paths.outputBaseRoot, 'cpp', 'c_api', 'ofsn_language.h');
  const generatedHarness = resolve(generatedRoot, 'deferred_callback_probe.cpp');
  for (const [target, label] of [
    [generatedCAbi, '生成的 Language C ABI 源'],
    [generatedCHeader, '生成的 Language C API 头'],
    [generatedHarness, 'deferred WASM 测试夹具源'],
  ]) {
    assertOwnedPath({ baseRoot: layout.paths.outputBaseRoot, target, label });
    if (!existsSync(target)) throw new Error(`${label}缺失：${toRepoPath(target)}`);
  }
  assertOwnedDirectoryTree({ baseRoot: root, target: fixtureRoot, label: '固定 deferred WASM CMake 夹具' });
  assertOwnedDirectoryTree({ baseRoot: layout.paths.outputBaseRoot, target: generatedRoot, label: 'deferred WASM 生成输出' });
  assertOwnedDirectoryTree({ baseRoot: layout.paths.outputBaseRoot, target: buildRoot, label: 'deferred WASM CMake 工作目录' });
  if (existsSync(resolve(buildRoot, 'CMakeCache.txt'))) {
    throw new Error('deferred WASM 测试夹具拒绝复用已有 CMake cache');
  }

  const { cmakeTools, emsdk, nativeTools, generator } = timing.run('test-fixture-tools', () => {
    const cmakeTools = resolveCmakeTools({ absolutePaths: true, allowRelativeOverrides: true });
    const preferred = createPreferredEmscriptenEnvironment({
      root,
      sourceRepoRoot: environment.OPENFSN_SOURCE_REPO_ROOT ?? root,
      ...(environment.OPENFSN_MANAGED_TOOLS_ROOT ? { managedToolsRoot: environment.OPENFSN_MANAGED_TOOLS_ROOT } : {}),
      environment,
    });
    const emsdk = resolveEmscriptenToolchain({ env: preferred.env });
    const nativeTools = process.platform === 'win32' ? resolveNativeTools({ allowMissing: true, activeOnly: true }) : null;
    const generator = selectWasmGenerator(cmakeTools);
    return { cmakeTools, emsdk, nativeTools, generator };
  });

  timing.run('test-fixture-configure', () => {
    const configureArgs = [
      '-S', fixtureRoot,
      '-B', buildRoot,
      `-DOFSL_OUTPUT_BASE_ROOT=${layout.paths.outputBaseRoot}`,
      `-DOFSL_GENERATED_OUTPUT_ROOT=${generatedRoot}`,
    ];
    appendCmakeToolchainArgs(configureArgs, emsdk);
    appendCmakeGeneratorArgs(configureArgs, { generator, ninja: cmakeTools.ninja });
    runBuildStep(cmakeTools.cmake, configureArgs, emsdk.env, nativeTools, generator,
      'configure fixed deferred callback WASM test fixture');
  });
  timing.run('test-fixture-build', () => {
    buildCmakeTargets({
      cmakeTools,
      emsdk,
      nativeTools,
      generator,
      buildDir: buildRoot,
      targetNames: ['ofsl_deferred_callback_probe'],
      force: false,
    }, runStep, 'build fixed deferred callback WASM test fixture');
  });

  const outputRoot = resolve(generatedRoot, 'wasm', 'deferred-callback');
  for (const extension of ['mjs', 'wasm']) {
    const artifact = resolve(outputRoot, `deferred_callback_probe.${extension}`);
    assertOwnedPath({ baseRoot: layout.paths.outputBaseRoot, target: artifact, label: `deferred WASM ${extension} 产物` });
    if (!existsSync(artifact)) throw new Error(`deferred WASM 夹具缺少产物：${toRepoPath(artifact)}`);
  }
  console.log(`built ${toRepoPath(resolve(outputRoot, 'deferred_callback_probe.mjs'))}`);
  console.log(`built ${toRepoPath(resolve(outputRoot, 'deferred_callback_probe.wasm'))}`);
}

export function planWasmGeneratorCheck({ moduleNames, sdkDependencyModules = [], layout }) {
  const generatorModules = [...new Set([...sdkDependencyModules, ...moduleNames])];
  return [
    'scripts/generator/generate-from-idl.mjs', '--check',
    ...(generatorModules.length === 1
      ? ['--module', generatorModules[0]]
      : ['--modules', generatorModules.join(',')]),
    '--out-dir', layout.paths.outputBaseRoot,
    '--mode', layout.paths.mode,
    ...(layout.paths.candidateId ? ['--candidate-id', layout.paths.candidateId] : []),
    '--output-target', layout.paths.outputTarget,
  ];
}

function verifyGeneratedModuleInputs(options, runNodeStep = runNode) {
  // 共享生成目录只做严格读回，全部通过后才进入 CMake。
  runNodeStep(planWasmGeneratorCheck(options), 'verify generated WASM inputs');
}

function prepareOfficialSqliteWasmInputs({ outputBaseRoot, wasmBuildDir, emsdk, nativeTools }) {
  const outputDirectory = resolve(wasmBuildDir, 'ofsl-sqlite-opfs');
  assertOwnedDirectoryTree({ baseRoot: outputBaseRoot, target: outputDirectory, label: 'SQLite 官方 OPFS glue 构建目录' });
  mkdirSync(outputDirectory, { recursive: true });

  const vendorRoot = resolve(root, 'third_party/sqlite3/wasm');
  const sqliteRoot = resolve(root, 'third_party/sqlite3');
  const cPpSource = resolve(vendorRoot, 'c-pp.c');
  const sqliteSource = resolve(sqliteRoot, 'sqlite3.c');
  const hostClang = resolve(emsdk.emsdk, 'upstream', 'bin', process.platform === 'win32' ? 'clang.exe' : 'clang');
  if (!existsSync(hostClang)) throw new Error(`Emscripten host clang 未找到：${hostClang}`);

  const cPpExecutable = resolve(outputDirectory, process.platform === 'win32' ? 'sqlite3-c-pp.exe' : 'sqlite3-c-pp');
  const cPpCandidate = resolve(outputDirectory, process.platform === 'win32'
    ? 'sqlite3-c-pp.candidate.exe' : 'sqlite3-c-pp.candidate');
  assertOwnedPath({ baseRoot: outputBaseRoot, target: cPpExecutable, label: 'SQLite 官方 c-pp 构建产物' });
  assertOwnedPath({ baseRoot: outputBaseRoot, target: cPpCandidate, label: 'SQLite 官方 c-pp 候选' });
  removeGeneratedCandidate(cPpCandidate);
  if (needsOfficialCppRebuild(cPpExecutable, [hostClang, cPpSource, sqliteSource])) {
    const objectDirectory = resolve(outputDirectory, 'objects');
    assertOwnedDirectoryTree({ baseRoot: outputBaseRoot, target: objectDirectory, label: 'SQLite 官方 c-pp object 目录' });
    mkdirSync(objectDirectory, { recursive: true });
    const sqliteDefines = process.platform === 'win32'
      ? ['/DSQLITE_OMIT_LOAD_EXTENSION', '/DSQLITE_OMIT_DEPRECATED', '/DSQLITE_OMIT_UTF16',
        '/DSQLITE_OMIT_SHARED_CACHE', '/DSQLITE_OMIT_WAL', '/DSQLITE_THREADSAFE=0', '/DSQLITE_TEMP_STORE=3']
      : ['-DSQLITE_OMIT_LOAD_EXTENSION', '-DSQLITE_OMIT_DEPRECATED', '-DSQLITE_OMIT_UTF16',
        '-DSQLITE_OMIT_SHARED_CACHE', '-DSQLITE_OMIT_WAL', '-DSQLITE_THREADSAFE=0', '-DSQLITE_TEMP_STORE=3'];
    // Windows .cmd/CRT 会剥掉分组引号；保留反斜杠以便 clang-cl argv 收到宏值的字面量引号。
    const compileArguments = process.platform === 'win32'
      ? ['--driver-mode=cl', '/nologo', '/Od', `/Fo:${objectDirectory}${sep}`, `/Fe:${cPpCandidate}`,
        '/DCMPP_DEFAULT_DELIM=\\\"//#\\\"', `/I${sqliteRoot}`, ...sqliteDefines, cPpSource, sqliteSource]
      : ['-O0', '-o', cPpCandidate, '-DCMPP_DEFAULT_DELIM="//#"', `-I${sqliteRoot}`,
        ...sqliteDefines, cPpSource, sqliteSource];
    try {
      if (process.platform === 'win32') {
        if (!nativeTools?.vcvars) throw new Error('Windows host clang 编译 SQLite 官方 c-pp 需要现有 MSVC vcvars');
        runWithVcvars({vcvars: nativeTools.vcvars, cwd: root,
          commands: [`"${hostClang}" ${compileArguments.map(quoteCmdArg).join(' ')}`],
          env: emsdk.env, timeout: WASM_BUILD_COMMAND_TIMEOUT_MS, label: 'build official SQLite c-pp'});
      } else {
        runCommand(hostClang, compileArguments, emsdk.env, 'build official SQLite c-pp');
      }
      renameSync(cPpCandidate, cPpExecutable);
    } catch (error) {
      removeFailedGeneratedCandidate(cPpCandidate, error);
      throw error;
    }
  }

  const preJs = resolve(outputDirectory, 'sqlite3-opfs-pre.js');
  const opfsJs = resolve(outputDirectory, 'sqlite3-vfs-opfs.es6-module.js');
  const preprocess = (sourcePath, outputPath, label) => {
    const candidatePath = `${outputPath}.candidate`;
    assertOwnedPath({ baseRoot: outputBaseRoot, target: candidatePath, label: `${label}候选` });
    assertOwnedPath({ baseRoot: outputBaseRoot, target: outputPath, label });
    removeGeneratedCandidate(candidatePath);
    try {
      runCommand(cPpExecutable, ['-f', sourcePath, '-o', candidatePath, '-Dtarget=es6-module'], emsdk.env, label);
      installGeneratedCandidate(candidatePath, outputPath);
    } catch (error) {
      removeFailedGeneratedCandidate(candidatePath, error);
      throw error;
    }
  };
  preprocess(resolve(vendorRoot, 'api/pre-js.c-pp.js'), preJs, 'preprocess official SQLite Emscripten glue');
  preprocess(resolve(vendorRoot, 'api/sqlite3-vfs-opfs.c-pp.js'), opfsJs, 'preprocess official SQLite OPFS VFS');

  const sqliteApiBootstrapParts = [
    'api/post-js-header.js',
    'api/sqlite3-api-prologue.js',
    'common/whwasmutil.js',
    'jaccwabyt/jaccwabyt.js',
    'api/sqlite3-api-glue.js',
    'api/sqlite3-vfs-helper.c-pp.js',
  ].map((path) => readFileSync(resolve(vendorRoot, path)));
  sqliteApiBootstrapParts.push(readFileSync(opfsJs));
  sqliteApiBootstrapParts.push(Buffer.from(
    "\nglobalThis.sqlite3ApiBootstrap.initializers.unshift((sqlite3) => { sqlite3.scriptInfo = {sqlite3Dir: new URL('./', import.meta.url).href}; });\n",
    'utf8'));
  sqliteApiBootstrapParts.push(readFileSync(resolve(vendorRoot, 'api/sqlite3-api-cleanup.js')));
  sqliteApiBootstrapParts.push(readFileSync(resolve(vendorRoot, 'api/post-js-footer.js')));
  const sqliteApiBootstrapBytes = Buffer.concat(sqliteApiBootstrapParts.flatMap((part) => [part, Buffer.from('\n', 'utf8')]));
  const preJsBytes = Buffer.concat([readFileSync(preJs), Buffer.from('\n', 'utf8'), sqliteApiBootstrapBytes]);
  const preJsCandidate = `${preJs}.candidate`;
  assertOwnedPath({ baseRoot: outputBaseRoot, target: preJs, label: 'SQLite 官方 pre-js' });
  assertOwnedPath({ baseRoot: outputBaseRoot, target: preJsCandidate, label: 'SQLite 官方 pre-js 候选' });
  removeGeneratedCandidate(preJsCandidate);
  try {
    writeFileSync(preJsCandidate, preJsBytes);
    installGeneratedCandidate(preJsCandidate, preJs);
  } catch (error) {
    removeFailedGeneratedCandidate(preJsCandidate, error);
    throw error;
  }
  return {preJs};
}

function needsOfficialCppRebuild(executable, inputs) {
  if (!existsSync(executable)) return true;
  const outputTime = statSync(executable).mtimeMs;
  return inputs.some((path) => statSync(path).mtimeMs > outputTime);
}

function installGeneratedCandidate(candidate, destination) {
  const contents = readFileSync(candidate);
  if (existsSync(destination) && readFileSync(destination).equals(contents)) {
    unlinkSync(candidate);
    return;
  }
  renameSync(candidate, destination);
}

function removeGeneratedCandidate(candidate) {
  try { unlinkSync(candidate); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function removeFailedGeneratedCandidate(candidate, failure) {
  try { removeGeneratedCandidate(candidate); }
  catch (cleanupError) {
    if (failure && typeof failure === 'object') failure.cleanupError = cleanupError;
  }
}

function configureWasm({
  cmakeTools,
  emsdk,
  nativeTools,
  generator,
  wasmBuildDir,
  moduleNames,
  sdkSurfaces,
  cmakeArguments,
  generatedRoot,
  nativeOutputRoot,
  outputBaseRoot,
  mode,
  candidateId,
  outputTarget,
  databaseOpfsValidation,
  filesystemOpfs,
  sqliteWasmInputs,
}) {
  const { cmake, ninja } = cmakeTools;
  const moduleCacheKey = moduleNames.length > 1 ? moduleNames.join(';') : moduleNames[0];
  const moduleCacheName = moduleNames.length > 1 ? 'OFSL_MODULES' : 'OFSL_MODULE';
  const existingModule = readCmakeCacheValue(wasmBuildDir, moduleCacheName);
  if (existingModule !== null && existingModule !== moduleCacheKey) {
    throw new Error('WASM CMake cache 与模块身份不一致，拒绝覆盖');
  }

  // 工具链 / 编译器旗标只在首次配置传入：CMake 在已配置目录上重复传入
  // CMAKE_TOOLCHAIN_FILE / CMAKE_C(XX)_COMPILER 会重跑编译器检测且丢失 Emscripten
  // 平台判定（误按 Windows 链接 kernel32 等），导致 reconfigure 失败；reconfigure
  // 复用缓存中的工具链即可，保证 native + wasm 重复构建确定性（P12）。
  const firstConfigure = !existsSync(resolve(wasmBuildDir, 'CMakeCache.txt'));
  const args = [
    '-S', root,
    '-B', wasmBuildDir,
    `-DOFSL_MODULE=${moduleNames[0]}`,
    `-DOFSL_SDK_SURFACE=${sdkSurfaces[0]}`,
    ...cmakeArguments,
    '-DOFSL_TARGET_WASM=ON',
    ...(moduleNames.length === 1 && moduleNames[0] === 'database'
      ? [`-DOFSL_DATABASE_OPFS_VALIDATION=${databaseOpfsValidation ? 'ON' : 'OFF'}`] : []),
    ...(filesystemOpfs ? ['-DOFSL_FILESYSTEM_OPFS_WASM=ON'] : []),
    ...(sqliteWasmInputs ? [
      `-DOFSL_DATABASE_WASM_PRE_JS=${sqliteWasmInputs.preJs}`,
    ] : []),
    '-DOFSL_ENABLE_BOTAN=ON',
    `-DOFSL_GENERATED_OUTPUT_ROOT=${generatedRoot}`,
    `-DOFSL_NATIVE_OUTPUT_ROOT=${nativeOutputRoot}`,
    `-DOFSL_OUTPUT_BASE_ROOT=${outputBaseRoot}`,
    `-DOFSL_OUTPUT_MODE=${mode}`,
    `-DOFSL_CANDIDATE_ID=${candidateId ?? ''}`,
    `-DOFSL_OUTPUT_TARGET=${outputTarget}`,
  ];
  if (firstConfigure) {
    appendCmakeToolchainArgs(args, emsdk);
  }

  appendCmakeGeneratorArgs(args, { generator, ninja });

  runBuildStep(cmake, args, emsdk.env, nativeTools, generator, 'configure wasm CMake graph');
}

export function buildWasm({ cmakeTools, emsdk, nativeTools, generator, wasmBuildDir, moduleNames, force }, runStep = runBuildStep) {
  return buildCmakeTargets({
    cmakeTools,
    emsdk,
    nativeTools,
    generator,
    buildDir: wasmBuildDir,
    targetNames: moduleNames.map((moduleName) => `ofsl_${moduleName}_wasm`),
    force,
  }, runStep, 'build wasm CMake target');
}

function buildCmakeTargets({ cmakeTools, emsdk, nativeTools, generator, buildDir, targetNames, force }, runStep, label) {
  const { cmake } = cmakeTools;
  const args = [
    '--build', buildDir,
    '--target', ...targetNames,
  ];
  if (generator !== 'NMake Makefiles') {
    args.push('--parallel');
    const parallelLevel = emsdk.env.CMAKE_BUILD_PARALLEL_LEVEL?.trim();
    if (parallelLevel) {
      const jobs = Number(parallelLevel);
      if (!/^\d+$/u.test(parallelLevel) || !Number.isSafeInteger(jobs) || jobs < 1) {
        throw new Error('CMAKE_BUILD_PARALLEL_LEVEL 必须是正整数');
      }
      // 无数字的 --parallel 会覆盖环境默认值，必须显式传入既有配置。
      args.push(String(jobs));
    }
  }
  if (force) {
    args.push('--clean-first');
  }

  const timeout = resolveWasmBuildCommandTimeout({
    targetCount: targetNames.length,
    environment: emsdk.env,
  });
  runStep(cmake, args, emsdk.env, nativeTools, generator, label, timeout);
}

function appendCmakeGeneratorArgs(args, { generator, ninja }) {
  if (generator === 'Ninja' && ninja) {
    args.push('-G', 'Ninja', `-DCMAKE_MAKE_PROGRAM=${ninja}`);
  } else if (generator === 'NMake Makefiles') {
    args.push('-G', 'NMake Makefiles');
  }
}

function appendCmakeToolchainArgs(args, emsdk) {
  args.push(
    `-DCMAKE_TOOLCHAIN_FILE=${emsdk.toolchainFile}`,
    `-DCMAKE_C_COMPILER=${emsdk.emcc}`,
    `-DCMAKE_CXX_COMPILER=${emsdk.emxx}`,
  );
}

function readCmakeCacheValue(wasmBuildDir, name, type = 'STRING') {
  const cachePath = resolve(wasmBuildDir, 'CMakeCache.txt');
  if (!existsSync(cachePath)) {
    return null;
  }
  const cache = readFileSync(cachePath, 'utf8');
  const match = cache.match(new RegExp(`^${name}:${type}=(.+)$`, 'm'));
  return match ? match[1] : null;
}

function runNode(args, label) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    shell: false,
    env: process.env,
    timeout: WASM_BUILD_COMMAND_TIMEOUT_MS,
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`${label ?? 'node command'} failed to start: ${describeProcessError(result.error)}`);
  }
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${label ?? `node ${args.join(' ')}`} failed${output ? `\n${output}` : ''}`);
  }
}

function describeProcessError(error) {
  const code = error?.code ?? 'UNKNOWN';
  const syscall = error?.syscall ?? 'spawn';
  return `code=${code} syscall=${syscall} message=${error?.message ?? 'unknown error'}`;
}

function runCommand(command, args, env, label, timeout = WASM_BUILD_COMMAND_TIMEOUT_MS) {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    encoding: 'utf8',
    shell: false,
    stdio: 'inherit',
    timeout,
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`${label} failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed (${command} ${args.join(' ')})`);
  }
}

function runBuildStep(command, args, env, nativeTools, generator, label, timeout = WASM_BUILD_COMMAND_TIMEOUT_MS) {
  if (process.platform === 'win32' && generator === 'NMake Makefiles') {
    if (!nativeTools?.vcvars) {
      throw new Error('MSVC vcvars64.bat is required for NMake-based WASM builds on Windows');
    }
    runWithVcvars({
      vcvars: nativeTools.vcvars,
      cwd: root,
      commands: [`"${command}" ${args.map(quoteCmdArg).join(' ')}`],
      env,
      label,
      timeout,
    });
    return;
  }
  runCommand(command, args, env, label, timeout);
}

function selectWasmGenerator({ ninja }) {
  if (ninja) {
    return 'Ninja';
  }
  if (process.platform === 'win32') {
    return 'NMake Makefiles';
  }
  return null;
}

function quoteCmdArg(arg) {
  return /\s/.test(arg) ? `"${String(arg).replace(/"/g, '""')}"` : String(arg);
}

function toRepoPath(path) {
  return path.slice(root.length + 1).replaceAll('\\', '/');
}
