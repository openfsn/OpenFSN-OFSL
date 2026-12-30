import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import test from 'node:test';

const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const ciSource = readFileSync(new URL('../../scripts/ci/ofsl-ci.mjs', import.meta.url), 'utf8');
const ciStagesSource = readFileSync(new URL('../../scripts/ci/ofsl-ci-stages.mjs', import.meta.url), 'utf8');
const ofstdNumericArtifactsSource = readFileSync(
  new URL('../executable-contracts/checkOfstdNumericArtifacts.mjs', import.meta.url),
  'utf8',
);
const executableContractsSource = readFileSync(
  new URL('../executable-contracts/check-executable-contracts.mjs', import.meta.url),
  'utf8',
);
const activeCompositeRuntimeSource = readFileSync(
  new URL('../executable-contracts/checkActiveCompositePublicSdkRuntime.mjs', import.meta.url),
  'utf8',
);

test('普通稳定 CI 保留公共阶段，只有精确 2.0.0 运行迁移阶段', async () => {
  const { ciStagesForLayout, OFSL_FULL_STAGE_NAMES } = await import('../../scripts/ci/ofsl-ci.mjs');
  const paths = { mode: 'release', candidateId: 'version-classification', outputBaseRoot: resolve('temp'), generated: resolve('temp/generated') };
  const names = (version) => ciStagesForLayout({ layout: { paths: { ...paths, version } } })
    .map((stage) => typeof stage === 'string' ? stage : stage.name);
  const ordinary = names('2.8.3');
  for (const name of [...OFSL_FULL_STAGE_NAMES, 'test:matrix:filesystem', 'test:matrix:logger', 'test:matrix:database', 'test:browser-authorization-host']) {
    assert.equal(ordinary.filter((entry) => entry === name).length, 1, name);
  }
  for (const name of ['test:migration-ofstd-post-cutover', 'test:migration-modules-post-cutover']) {
    assert.equal(ordinary.includes(name), false, name);
    assert.equal(names('2.0.0').filter((entry) => entry === name).length, 1, name);
  }
  for (const version of ['2.0.0-rc.1', '2.0.0+build.1']) assert.throws(() => names(version), /2\.0/u);
  for (const version of [undefined, 'invalid']) assert.throws(() => names(version), /有效版本/u);
});

test('OFSTD 聚合调度在累计超过旧截止后仍启动下一契约单元', async (t) => {
  const { runOfstdMatrix } = await import('../modules/ofstd/check-matrix.mjs');
  let elapsed = 0;
  const originalNow = Date.now();
  t.mock.method(Date, 'now', () => originalNow + elapsed);
  const started = [];
  await runOfstdMatrix([], { runSuite(entry, options) {
    assert.equal(options.deadline, undefined, '聚合层不得给不同契约单元分配同一累计截止');
    started.push(entry.moduleName);
    elapsed += 20 * 60 * 1000;
  } });
  assert.ok(started.length >= 2);
  assert.ok(elapsed > 30 * 60 * 1000);
  assert.equal(new Set(started).size, started.length);
});

test('CI 只公开 fast、tooling、full 且不把 full 伪装成 release', () => {
  assert.equal(packageJson.scripts.ci, 'node scripts/ci/ofsl-ci.mjs --profile full');
  assert.equal(packageJson.scripts['ci:full'], undefined);
  assert.equal(packageJson.scripts['ci:release'], undefined);
  assert.equal(packageJson.scripts['ci:plan0017'], undefined);
  assert.doesNotMatch(ciSource, /release:\s*'full'|plan0017:\s*\{/);
  assert.match(ciSource, /full:\s*\{/);
});

test('fast profile 的 Generator 门禁只检查 active 交付范围', () => {
  const fastStages = extractArrayBlock(ciStagesSource, 'FAST_STAGES');
  assert.match(fastStages, /\n\s*'check:generator',/u);
  assert.match(fastStages, /\n\s*'check:module-dependency-dag',/u);
  assert.doesNotMatch(fastStages, /generate-from-idl\.mjs|--all-modules|--allow-partial-dist/u);
});

test('package-config reader/API 契约由既有 package-metadata stage 执行', () => {
  const fastStages = extractArrayBlock(ciStagesSource, 'FAST_STAGES');
  assert.match(fastStages, /'check:package-metadata'/u);
  assert.doesNotMatch(fastStages, /'test:package-config'/u);
  assert.match(packageJson.scripts['check:package-metadata'], /npm run test:package-config/u);
  for (const name of ['packageConfig', 'packagePaths', 'packageConfigConsumer', 'packageApi']) {
    assert.ok(packageJson.scripts['test:package-config'].includes(`tests/config/${name}.test.mjs`));
  }
  assert.match(packageJson.scripts['check:package-metadata'], /npm run test:ecosystem-delivery/u);
});

test('fast profile 内的 OFSTD 产物契约复用公开 Generator 门禁', () => {
  assert.match(ofstdNumericArtifactsSource, /runCiProfile/u);
  assert.match(ofstdNumericArtifactsSource, /stages:\s*\['check:generator'\]/u);
  assert.doesNotMatch(ofstdNumericArtifactsSource, /generate-from-idl\.mjs|--all-modules|--allow-partial-dist/u);
});

test('current 可执行契约不得重新接入历史 schema 1.x composite runtime', () => {
  assert.doesNotMatch(executableContractsSource, /checkCompositePublicSdkRuntime\.mjs/u);
  assert.match(executableContractsSource, /currentIdlGenerationScope\.test\.mjs/u);
  assert.match(executableContractsSource, /checkActiveCompositePublicSdkRuntime\.mjs/u);
  assert.match(activeCompositeRuntimeSource, /scripts\/compiler\/compile-dsl\.mjs/u);
  assert.match(activeCompositeRuntimeSource, /scripts\/generator\/generate-from-idl\.mjs/u);
  assert.match(activeCompositeRuntimeSource, /scripts\/sdk\/build-sdk\.mjs/u);
  assert.match(
    activeCompositeRuntimeSource,
    /createPreferredTypeScriptEnvironment\(\{\s*root:\s*repoRoot,\s*environment:\s*process\.env\s*\}\)/u,
  );
  assert.match(
    activeCompositeRuntimeSource,
      /compileTypeScriptProject\(\s*\{\s*tsconfigPath:\s*resolve\(sdkRoot,\s*['"`]tsconfig\.json['"`]\)\s*,\s*typescriptRoot:\s*typeScriptSelection\.toolchain\.typescriptRoot\s*,?\s*\}\s*\);/u,
      'current SDK 编译必须使用真实 tsc TypeScript API 与正式选择的受管 package root',
  );
    assert.doesNotMatch(activeCompositeRuntimeSource, /typeScriptSelection\.toolchain\.compilerPath/u,
      'current SDK 编译不得退回旧的 tsc CLI 调用链');
  assert.doesNotMatch(activeCompositeRuntimeSource, /['"`]node_modules\/typescript\/bin\/tsc['"`]/u);
  assert.doesNotMatch(
    activeCompositeRuntimeSource,
    /resolve\(\s*repoRoot\s*,\s*['"`]node_modules['"`]\s*,\s*['"`]typescript['"`]\s*,\s*['"`]bin['"`]\s*,\s*['"`]tsc['"`]\s*\)/u,
  );
  assert.match(activeCompositeRuntimeSource, /mkRepoTempDir[\s\S]*cleanupRepoTempDir/u);
  assert.match(activeCompositeRuntimeSource, /ofsn_path_stat/u);
  assert.doesNotMatch(activeCompositeRuntimeSource, /ofsn_path_stat_with_auth/u);
  assert.match(activeCompositeRuntimeSource, /Metadata\.stat/u);
  assert.match(activeCompositeRuntimeSource, /size:\s*7n/u);
  assert.doesNotMatch(
    activeCompositeRuntimeSource,
    /scripts\/(?:compiler|generator)\/lib\/|transpileModule|readCurrentV2CSymbol/u,
    'current runtime 契约必须调用生产 CLI 与真实 tsc，不得重组私有 Pass 或自证',
  );
});

test('full profile 只编排 active C++ Native 与 TS/WASM', () => {
  const fullStages = extractArrayBlock(ciSource, 'FULL_STAGES');
  assert.match(fullStages, /'test:crypto-wasm'/);
  assert.match(fullStages, /'test:crypto-native'/);
  assert.match(fullStages, /name:\s*'test:matrix:crypto'/);
  assert.doesNotMatch(fullStages, /node|php|java|python|batch1/i);
});

test('full profile 在 Native 重生成后编译 SDK，随后运行 WASM 与 matrix', () => {
  const fullStages = extractArrayBlock(ciSource, 'FULL_STAGES');
  const nativeIndex = fullStages.indexOf("'test:crypto-native'");
  const sdkBuildIndex = fullStages.indexOf("'build:sdk'");
  const wasmIndex = fullStages.indexOf("'test:crypto-wasm'");
  const matrixIndex = fullStages.indexOf("name: 'test:matrix:crypto'");

  assert.ok(
    nativeIndex >= 0 && nativeIndex < sdkBuildIndex && sdkBuildIndex < wasmIndex && wasmIndex < matrixIndex,
    'Native Generator 会清理 TS owner 派生产物；build:sdk 必须在最后一次生成后、WASM/matrix 使用前运行',
  );
});

test('full profile 先构建 OFSTD Native/WASM，再让 runtime matrix 复用产物', () => {
  const fullStages = extractArrayBlock(ciSource, 'FULL_STAGES');
  assert.match(fullStages, /name:\s*'test:ofstd-native'[\s\S]*?args:\s*\['tests\/ofstd\/native\/check-native\.mjs',\s*'--build'\]/);
  assert.match(fullStages, /name:\s*'test:ofstd-wasm'[\s\S]*?args:\s*\['tests\/ofstd\/wasm\/check-wasm\.mjs',\s*'--build'\]/);
  assert.match(fullStages, /name:\s*'test:ofstd-matrix'[\s\S]*?args:\s*\['tests\/modules\/ofstd\/check-matrix\.mjs'\]/);
  const nativeIndex = fullStages.indexOf("name: 'test:ofstd-native'");
  const wasmIndex = fullStages.indexOf("name: 'test:ofstd-wasm'");
  const matrixIndex = fullStages.indexOf("name: 'test:ofstd-matrix'");
  assert.ok(nativeIndex >= 0 && nativeIndex < wasmIndex && wasmIndex < matrixIndex);
});

test('full profile 保留单模块 cold build 预算，聚合编排不设累计上限', async () => {
  assert.ok(stageBudgetSeconds(ciSource, 'full', 'test:crypto-wasm') >= 360);
  assert.ok(stageBudgetSeconds(ciSource, 'full', 'test:crypto-native') >= 1200);
  const { resolveCiStageTimeoutMs } = await import('../../scripts/ci/ofsl-ci.mjs');
  const { DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS } = await import('../../scripts/native/native-build-timeout.mjs');
  const { WASM_BUILD_COMMAND_TIMEOUT_MS } = await import('../../scripts/wasm/wasm-build-timeout.mjs');
  const root = resolve(import.meta.dirname, '../..');
  const options = { profileDefinition: { defaultStageBudgetSeconds: 180 }, sourceRoot: root, outputRoot: root, environment: {} };
  for (const stageName of ['build:sdk','test:runtime-authority','test:sdk-owner-parts',
    'test:ofstd-native','test:ofstd-wasm','test:ofstd-matrix',
    'check:package-metadata','check:generator-template-contracts','test:cpp-canonical-adapter',
    'test:executable-contracts','test:ofstd-evidence-blockers','test:wasm-path-prefix-map','test:matrix:crypto',
    'test:network-http2-e2e','test:v221-v225-native-selfcontained','test:v221-v225-native-acceptance',
    'test:v221-v225-wasm-parity','test:v224-browser-opfs']) {
    assert.equal(resolveCiStageTimeoutMs({ ...options, stageName }), undefined, `${stageName} 不得套所有单元的累计时限`);
  }
  assert.equal(resolveCiStageTimeoutMs({ ...options, stageName: 'validate:schema' }), 180000, '独立检查仍有局部预算');
  assert.equal(DEFAULT_NATIVE_CMAKE_BUILD_TIMEOUT_MS, 700000, 'Native单元预算保持');
  assert.equal(WASM_BUILD_COMMAND_TIMEOUT_MS, 400000, 'WASM单元预算保持');
});

test('完整CI读回拒绝未执行/复用/缺失stage，保留既有元数据边界', async () => {
  const ci = await import('../../scripts/ci/ofsl-ci.mjs');
  assert.equal(typeof ci.assertRecordedCiExecutionComplete,'function');
  const complete = { executionComplete: true, requiredStages: ['one','two'], executedStages: ['one','two'],
    verifiedReusedStages: [], notExecuted: [], partial: true, executionMetadataComplete: false };
  assert.doesNotThrow(()=>ci.assertRecordedCiExecutionComplete(complete),'沿既有本机执行门槛，不把元数据不足提升为可复用GO');
  for (const change of [{ executionComplete: false }, { verifiedReusedStages: ['one'] },
    { notExecuted: ['two'] }, { executedStages: ['one'] }, { requiredStages: ['one','one'] }]) {
    assert.throws(()=>ci.assertRecordedCiExecutionComplete({ ...complete,...change }),/完整CI|真实执行|必需阶段/u);
  }
  assert.throws(()=>ci.assertRecordedCiExecutionComplete({ status: 'passed' }),/完整CI/u,'不相信绿色摘要');
});

test('完整CI引用必须显式指定、限定本仓且保留原始摘要校验', async () => {
  const ci = await import('../../scripts/ci/ofsl-ci.mjs');
  assert.equal(typeof ci.readRecordedCiExecutionReference,'function');
  const { readCiExecutionEvidence } = await import('../../scripts/ci/ofsl-ci-evidence.mjs');
  const parent = resolve(import.meta.dirname,'../../temp/filesystem-error-contract-20261101');
  mkdirSync(parent,{recursive:true});
  const root = mkdtempSync(resolve(parent,'ci-reference-'));
  try {
    writeFileSync(resolve(root,'README.md'),'本次CI引用与篡改反例的独占夹具，测试后仅清理本子目录。\n');
    const rawPath=resolve(root,'execution.json'), referencePath=resolve(root,'reference.json');
    const original='{"ok":true}\n';
    writeFileSync(rawPath,original);
    const reference={path:'execution.json',sha256:createHash('sha256').update(original).digest('hex')};
    writeFileSync(referencePath,JSON.stringify(reference));
    assert.throws(()=>ci.readRecordedCiExecutionReference({sourceRoot:root,environment:{}}),/OPENFSN_OFSL_CI_EXECUTION_REFERENCE/u);
    const environment={OPENFSN_OFSL_CI_EXECUTION_REFERENCE:referencePath};
    assert.deepEqual(ci.readRecordedCiExecutionReference({sourceRoot:root,environment}),reference);
    writeFileSync(rawPath,'{"ok":false}\n');
    assert.throws(()=>readCiExecutionEvidence({sourceRoot:root,evidencePath:reference.path,expectedDigest:reference.sha256}),/摘要/u);
    writeFileSync(referencePath,JSON.stringify({...reference,sha256:'not-a-digest'}));
    assert.throws(()=>ci.readRecordedCiExecutionReference({sourceRoot:root,environment}),/摘要|引用/u);
    assert.throws(()=>ci.readRecordedCiExecutionReference({sourceRoot:root,environment:{OPENFSN_OFSL_CI_EXECUTION_REFERENCE:resolve(root,'../outside.json')}}),/越|root|根|路径/u);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test('full profile 在 SDK 编译前验证 Native Context 与共享 Provider 的真实归属', async () => {
  const { OFSL_FULL_STAGES } = await import('../../scripts/ci/ofsl-ci.mjs');
  const stage = OFSL_FULL_STAGES.find((item) => item.name === 'test:network-context-owner');
  assert.ok(stage, 'full 必须包含能捕获跨 DLL Context 回归的真实 Native 桥接验收');
  assert.deepEqual(stage.args, ['--test', 'tests/modules/network/server.test.mjs']);
  const names = OFSL_FULL_STAGES.map((item) => typeof item === 'string' ? item : item.name);
  assert.ok(names.indexOf(stage.name) < names.indexOf('build:sdk'), 'Native 重生成后必须再编译 SDK');
  assert.ok(stageBudgetSeconds(ciSource, 'full', stage.name) >= 1200, 'Native 桥接保留冷构建预算');
  for (const profile of ['FAST_STAGES', 'TOOLING_STAGES']) {
    assert.doesNotMatch(extractArrayBlock(profile === 'FAST_STAGES' ? ciStagesSource : ciSource, profile), /test:network-context-owner/);
  }
});

test('full profile 必须纳入 P005 Core/PAL/consumer focused gate，tooling 不得伪装覆盖 platform', async () => {
  const { OFSL_FULL_STAGES, PLATFORM_P005_FOCUSED_STAGE } = await import('../../scripts/ci/ofsl-ci.mjs');
  const names = OFSL_FULL_STAGES.map((stage) => (typeof stage === 'string' ? stage : stage.name));
  assert.ok(names.includes('test:platform-p005-focused'));
  assert.equal(PLATFORM_P005_FOCUSED_STAGE.name, 'test:platform-p005-focused');

  const stageArgs = PLATFORM_P005_FOCUSED_STAGE.args;
  for (const path of [
    'tests/modules/platform/cpuListCore.test.mjs',
    'tests/platform/cpuListPalContract.test.mjs',
    'tests/platform/platformExamplesContract.test.mjs',
    'tests/examples/platformSourceFreeCpp.test.mjs',
  ]) {
    assert.ok(stageArgs.includes(path), `P005 focused gate 缺少 ${path}`);
  }
  assert.equal(
    stageArgs.includes('tests/platform/cpuListLinuxSmoke.test.mjs'),
    process.platform === 'linux',
    'Linux fixture 只能在 Linux 宿主运行，不能让 Windows skip 冒充通过',
  );
  assert.equal(
    stageArgs.includes('tests/platform/cpuListWindowsSmoke.test.mjs'),
    process.platform === 'win32',
    'Windows fixture 只能在 Windows 宿主运行，不能让 Linux skip 冒充通过',
  );
  assert.equal(
    stageArgs.includes('tests/platform/cpuListAppleHelperSmoke.test.mjs'),
    process.platform === 'win32',
    'Apple fixture 只在当前可控 Windows fixture 宿主运行',
  );

  const toolingStages = extractArrayBlock(ciSource, 'TOOLING_STAGES');
  assert.doesNotMatch(toolingStages, /platform|P005/u);
});

test('full 的既有 SDK owner 门禁覆盖单 profile 生成闭包', () => {
  assert.match(extractArrayBlock(ciSource, 'FULL_STAGES'), /'test:sdk-owner-parts'/u);
  assert.ok(packageJson.scripts['test:sdk-owner-parts'].includes('tests/sdk/network-composition-package.test.mjs'),
    'SDK owner 门禁必须执行真实单 profile 的声明依赖回归');
});

test('fast 与 full profile 必须纳入 v2.11-v2.15 核心门禁与 platform v2.15 安全跨端测试', async () => {
  const { FAST_STAGES } = await import('../../scripts/ci/ofsl-ci-stages.mjs');
  const { OFSL_FULL_STAGES } = await import('../../scripts/ci/ofsl-ci.mjs');
  const evolutionStage = FAST_STAGES.find((stage) => typeof stage === 'object' && stage.name === 'test:v2-evolution-contracts');
  assert.ok(evolutionStage, 'FAST_STAGES 必须包含 test:v2-evolution-contracts');
  for (const path of [
    'tests/generator/webTargetCompileError.test.mjs',
    'packages/ofsl-log-kit/test/logKit.test.mjs',
    'tests/modules/platform/platformApiContract.test.mjs',
  ]) {
    assert.ok(evolutionStage.args.includes(path), `test:v2-evolution-contracts 缺少 ${path}`);
  }
  assert.ok(stageBudgetSeconds(ciSource, 'fast', 'test:v2-evolution-contracts') >= 180);

  const platformSecurityStage = OFSL_FULL_STAGES.find((stage) => typeof stage === 'object' && stage.name === 'test:platform-v215-security');
  assert.ok(platformSecurityStage, 'FULL_STAGES 必须包含 test:platform-v215-security');
  for (const path of [
    'tests/platform/platformAppCapabilitiesSecurity.test.mjs',
    'tests/platform/platformWebTargetAndBridge.test.mjs',
  ]) {
    assert.ok(platformSecurityStage.args.includes(path), `test:platform-v215-security 缺少 ${path}`);
  }
  assert.ok(stageBudgetSeconds(ciSource, 'full', 'test:platform-v215-security') >= 360);
  for (const profile of ['FAST_STAGES', 'TOOLING_STAGES']) {
    assert.doesNotMatch(extractArrayBlock(profile === 'FAST_STAGES' ? ciStagesSource : ciSource, profile), /test:platform-v215-security/u);
  }
});

test('fast 与 full profile 必须完整接入 v2.20-v2.25 契约、HTTP/2、Native、WASM parity 与 OPFS 阶段', async () => {
  const { FAST_STAGES } = await import('../../scripts/ci/ofsl-ci-stages.mjs');
  const { OFSL_FULL_STAGE_NAMES, applyOptionalSkipPatterns } = await import('../../scripts/ci/ofsl-ci.mjs');
  const { NATIVE_ACCEPTANCE_TESTS, REQUIRED_NATIVE_BUILDS } = await import('../../scripts/ci/run-native-acceptance-suite.mjs');
  const { WASM_PARITY_TESTS, REQUIRED_WEB_PROFILES } = await import('../../scripts/ci/run-wasm-parity-suite.mjs');
  const { OPFS_NODE_TEST, OPFS_BROWSER_TEST } = await import('../../scripts/ci/run-browser-opfs-suite.mjs');

  assert.ok(FAST_STAGES.includes('test:v220-v225-contracts'), 'FAST_STAGES 必须接入 test:v220-v225-contracts');
  assert.ok(stageBudgetSeconds(ciSource, 'fast', 'test:v220-v225-contracts') >= 180);
  assert.ok(stageBudgetSeconds(ciSource, 'tooling', 'test:v220-v225-contracts') >= 180);
  for (const rel of [
    'tests/hardware/hardwarePrivacyAndWebContract.test.mjs',
    'tests/sdk/hardwareMultiUnitComposition.test.mjs',
    'tests/quality/checkNoDirectStdout.test.mjs',
    'tests/quality/errorRegistrySsot.test.mjs',
    'tests/quality/securityLimitsSsot.test.mjs',
    'tests/compiler/ofslTypesImport.test.mjs',
    'tests/generator/cppTargetDiagnostics.test.mjs',
  ]) {
    assert.ok(packageJson.scripts['test:v220-v225-contracts'].includes(rel), `test:v220-v225-contracts 缺少 ${rel}`);
  }

  const fullOnlyStages = [
    'test:network-http2-e2e',
    'test:v221-v225-native-selfcontained',
    'test:v221-v225-native-acceptance',
    'test:v221-v225-wasm-parity',
    'test:v224-browser-opfs',
  ];
  for (const name of fullOnlyStages) {
    assert.ok(OFSL_FULL_STAGE_NAMES.includes(name), `FULL_STAGES 缺少 ${name}`);
    assert.equal(typeof packageJson.scripts[name], 'string', `package.json 缺少 ${name}`);
    for (const profile of ['FAST_STAGES', 'TOOLING_STAGES']) {
      assert.equal(
        extractArrayBlock(profile === 'FAST_STAGES' ? ciStagesSource : ciSource, profile).includes(name),
        false,
        `${profile} 不得混入重型阶段 ${name}`,
      );
    }
  }

  assert.ok(
    OFSL_FULL_STAGE_NAMES.indexOf('test:crypto-native') < OFSL_FULL_STAGE_NAMES.indexOf('test:v221-v225-native-selfcontained'),
    'test:v221-v225-native-selfcontained 必须排在 test:crypto-native 后以复用 ofsl_botan',
  );
  assert.ok(
    OFSL_FULL_STAGE_NAMES.indexOf('test:network-context-owner') < OFSL_FULL_STAGE_NAMES.indexOf('test:network-http2-e2e'),
    'test:network-http2-e2e 必须排在 test:network-context-owner 后复用网络基础库',
  );
  for (const preSdkStage of ['test:v221-v225-native-selfcontained', 'test:network-http2-e2e', 'test:v221-v225-native-acceptance']) {
    assert.ok(
      OFSL_FULL_STAGE_NAMES.indexOf(preSdkStage) < OFSL_FULL_STAGE_NAMES.indexOf('build:sdk'),
      `${preSdkStage} 会触发 Native/Generator，必须排在 build:sdk 之前`,
    );
  }
  assert.ok(
    OFSL_FULL_STAGE_NAMES.indexOf('test:v221-v225-wasm-parity') < OFSL_FULL_STAGE_NAMES.indexOf('test:platform-v215-security'),
    'test:platform-v215-security 需复用 platform/secret_store/app_shell Web WASM，必须排在 test:v221-v225-wasm-parity 之后',
  );
  assert.equal(NATIVE_ACCEPTANCE_TESTS.length, 5);
  assert.equal(REQUIRED_NATIVE_BUILDS.length, 15);
  assert.equal(WASM_PARITY_TESTS.length, 5);
  assert.equal(REQUIRED_WEB_PROFILES.length, 23);
  assert.equal(OPFS_NODE_TEST, 'tests/filesystem/opfsNegativeAndFallback.test.mjs');
  assert.equal(OPFS_BROWSER_TEST, 'tests/filesystem/web/opfsManagedFilesystem.test.mjs');

  const cryptoBrowserStage = { name: 'test:crypto-wasm-browser' };
  const opfsBrowserStage = { name: 'test:v224-browser-opfs' };
  applyOptionalSkipPatterns([cryptoBrowserStage, opfsBrowserStage]);
  assert.deepEqual(opfsBrowserStage.optionalSkipPatterns, cryptoBrowserStage.optionalSkipPatterns);
});

function stageBudgetSeconds(source, profileName, stageName) {
  const profileBlock = extractProfileBlock(source, profileName);
  const overrideMatch = profileBlock.match(new RegExp(`'${stageName}':\\s*(\\d+)`));
  if (overrideMatch) return Number(overrideMatch[1]);
  const defaultMatch = profileBlock.match(/defaultStageBudgetSeconds:\s*(\d+)/);
  assert.ok(defaultMatch, `${profileName} 缺少 defaultStageBudgetSeconds`);
  return Number(defaultMatch[1]);
}

function extractProfileBlock(source, profileName) {
  const startToken = `  ${profileName}: {`;
  const start = source.indexOf(startToken);
  assert.notEqual(start, -1, `${profileName} profile 缺失`);
  const remaining = source.slice(start);
  const nextProfile = remaining.indexOf('\n  },\n  ', startToken.length);
  const end = nextProfile === -1 ? remaining.indexOf('\n  },', startToken.length) : nextProfile + '\n  },'.length;
  assert.notEqual(end, -1, `${profileName} profile 结束边界缺失`);
  return remaining.slice(0, end);
}

function extractArrayBlock(source, constName) {
  const startToken = `const ${constName} = [`;
  const start = source.indexOf(startToken);
  assert.notEqual(start, -1, `${constName} 数组缺失`);
  const end = source.indexOf('\n];', start);
  assert.notEqual(end, -1, `${constName} 数组结束边界缺失`);
  return source.slice(start, end);
}
