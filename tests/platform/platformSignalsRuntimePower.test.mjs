// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-platform-signals
// Plan0010 P4.2：platform SignalWatch、OsRuntimeStats 与 Power.info Windows 实测及 Web 负向 tsc 校验。
import assert from 'node:assert/strict';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runMsvcCompile } from '../../scripts/native/run-with-vcvars.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { projectWebDeclarationTree } from '../../scripts/sdk/web-declaration-projection.mjs';
import { repoRoot } from '../config/testSupport.mjs';
import { runCommandResult } from '../framework/run-command.mjs';

const tempBase = resolve(repoRoot, 'temp');

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function buildThreeSlotPackage(workspace, { moduleName, packageName, entryName, typesName, idl }) {
  const genOutputRoot = join(workspace, `gen-out-${moduleName}`);
  const genRoot = join(genOutputRoot, 'gen');
  const genResult = runGenerator({
    moduleName,
    outputRoot: genOutputRoot,
    generatedRoot: genRoot,
    outputTarget: 'web',
  });
  assert.deepEqual(genResult.failures, [], `${moduleName} Web IDL 生成失败：${genResult.failures.join('; ')}`);

  const nodeModulesRoot = join(workspace, 'node_modules');
  const srcRuntime = join(repoRoot, 'packages/ofsl-runtime');
  const dstRuntime = join(nodeModulesRoot, '@openfsn/ofsl-runtime');
  if (!existsSync(join(dstRuntime, 'package.json'))) {
    mkdirSync(dstRuntime, { recursive: true });
    cpSync(join(srcRuntime, 'package.json'), join(dstRuntime, 'package.json'));
    cpSync(join(srcRuntime, 'dist'), join(dstRuntime, 'dist'), { recursive: true });
  }

  const pkgRoot = join(nodeModulesRoot, packageName);
  const tsDir = join(pkgRoot, 'ts');
  const jsDir = join(pkgRoot, 'js');
  const defaultTypesDir = join(pkgRoot, 'types/default');
  const webTypesDir = join(pkgRoot, 'types/web');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(defaultTypesDir, { recursive: true });

  cpSync(join(genRoot, `ts/${moduleName}`), tsDir, { recursive: true });

  const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi: ts });
  compileTypeScriptProject({
    tsconfigPath: join(tsDir, 'tsconfig.json'),
    typescriptApi: ts,
    compilationBatch,
    compilerOptions: {
      rootDir: tsDir,
      outDir: jsDir,
      declarationDir: defaultTypesDir,
    },
  });

  projectWebDeclarationTree({
    defaultTypesDir,
    webTypesDir,
    unitIdls: [idl],
    rootUnit: moduleName,
  });

  const makeExportsEntry = (stem) => ({
    'ofsl-web': { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    browser: { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    'openfsn-src': `./ts/${stem}.ts`,
    default: { types: `./types/default/${stem}.d.ts`, default: `./js/${stem}.js` },
  });

  writeText(
    join(pkgRoot, 'package.json'),
    `${JSON.stringify({
      name: packageName,
      version: idl.idlVersion ?? '2.1.0',
      type: 'module',
      peerDependencies: { typescript: '>=5.8.3' },
      exports: {
        '.': makeExportsEntry(entryName),
        [`./${typesName}`]: makeExportsEntry(typesName),
        './package.json': './package.json',
      },
    }, null, 2)}\n`,
  );

  return pkgRoot;
}

function runConsumerTypeCheck(entryFile, customConditions) {
  const options = {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts'],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    customConditions,
  };
  const host = ts.createCompilerHost(options);
  const program = ts.createProgram([entryFile], options, host);
  return ts.getPreEmitDiagnostics(program);
}

function formatDiagnostics(diagnostics) {
  return diagnostics
    .map((diag) => `TS${diag.code}: ${ts.flattenDiagnosticMessageText(diag.messageText, ' ')}`)
    .join('\n');
}

test('用例 1：Windows Native 链接真实 ofsl_libuv 产物验证 SignalWatch、OsRuntimeStats 与 Power.info', {
  skip: process.platform !== 'win32',
  timeout: 180_000,
}, (context) => {
  const testSource = resolve(repoRoot, 'tests/platform/native/platform_signals_runtime_test.cpp');
  assert.equal(existsSync(testSource), true, `缺少 Native 测试源码：${testSource}`);

  const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'windows-x64' });
  const nativePlatformDir = resolve(layout.paths.libraries, 'native/platform');
  const nativeHardwareDir = resolve(layout.paths.libraries, 'native/hardware');
  const genSdkIncludeDir = resolve(layout.paths.generated, 'cpp_sdk/platform');
  const genHardwareSdkIncludeDir = resolve(layout.paths.generated, 'cpp_sdk/hardware');
  const platformDll = resolve(nativePlatformDir, 'ofsl_platform.dll');
  const platformImportLib = resolve(nativePlatformDir, 'ofsl_platform.lib');
  const hardwareDll = resolve(nativeHardwareDir, 'ofsl_hardware.dll');
  const hardwareImportLib = resolve(nativeHardwareDir, 'ofsl_hardware.lib');

  assert.equal(existsSync(platformDll), true, `缺少已构建 ofsl_platform.dll：${platformDll}`);
  assert.equal(existsSync(platformImportLib), true, `缺少已构建 ofsl_platform.lib：${platformImportLib}`);
  assert.equal(existsSync(hardwareDll), true, `缺少已构建 ofsl_hardware.dll：${hardwareDll}`);
  assert.equal(existsSync(hardwareImportLib), true, `缺少已构建 ofsl_hardware.lib：${hardwareImportLib}`);
  assert.equal(existsSync(resolve(genSdkIncludeDir, 'Platform.hpp')), true, `缺少生成的 Platform.hpp：${genSdkIncludeDir}`);
  assert.equal(existsSync(resolve(genHardwareSdkIncludeDir, 'Hardware.hpp')), true, `缺少生成的 Hardware.hpp：${genHardwareSdkIncludeDir}`);

  mkdirSync(tempBase, { recursive: true });
  const workDir = mkdtempSync(join(tempBase, 'platform-signals-runtime-win-'));
  writeText(join(workDir, 'README.md'), '归属：Plan0010 P4.2 platform SignalWatch/Runtime/Power Windows Native 实测临时目录，测试结束自动清理。\n');
  context.after(() => rmSync(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }));

  copyFileSync(platformDll, join(workDir, 'ofsl_platform.dll'));
  copyFileSync(hardwareDll, join(workDir, 'ofsl_hardware.dll'));
  const exePath = join(workDir, 'platform_signals_runtime_test.exe');
  const tools = resolveNativeTools();

  const compileResult = runMsvcCompile({
    vcvars: tools.vcvars,
    cwd: workDir,
    sources: [testSource],
    includeDirectories: [
      genSdkIncludeDir,
      genHardwareSdkIncludeDir,
      resolve(repoRoot, 'cpp/c_api'),
      resolve(repoRoot, 'cpp/runtime'),
    ],
    output: exePath,
    linkLibraries: [platformImportLib, hardwareImportLib],
    label: 'Plan0010 P4.2 platform SignalWatch/Runtime/Power Windows Native 实测编译',
    temporaryDirectory: workDir,
  });
  assert.equal(compileResult.status, 0, compileResult.stderr || compileResult.stdout);

  const runResult = runCommandResult(exePath, [], {
    cwd: workDir,
    timeout: 30_000,
    windowsHide: true,
  });
  assert.equal(runResult.error, undefined, runResult.error?.message);
  assert.equal(runResult.status, 0, `Windows 实测运行失败：\n${runResult.stdout}\n${runResult.stderr}`);
  assert.match(runResult.stdout, /PLATFORM_SIGNALS_RUNTIME_POWER_OK/u);
});

test('用例 2：platform SignalWatch/Runtime/Power 新增 OS 专属能力在 Web types/web/ 下触发 TS2684 编译期报错', (context) => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(join(tempBase, 'platform-signals-runtime-web-tsc-'));
  writeText(join(workspace, 'README.md'), '归属：Plan0010 P4.2 platform SignalWatch/Runtime/Power Web 负向 tsc 校验临时目录，测试结束自动清理。\n');
  context.after(() => rmSync(workspace, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }));

  const platformIdl = JSON.parse(readFileSync(join(repoRoot, 'ofsl/idl/platform/platform.json'), 'utf8'));
  const hardwareIdl = JSON.parse(readFileSync(join(repoRoot, 'ofsl/idl/hardware/hardware.json'), 'utf8'));
  const funcs = platformIdl.services.Platform.functions;
  const hwFuncs = hardwareIdl.services.Hardware.functions;
  const expectedReasons = {
    signalOpen: funcs.signalWatchOpen.attributes.targetSupport.webReason,
    signalNext: funcs.signalWatchNext.attributes.targetSupport.webReason,
    signalClose: funcs.signalWatchClose.attributes.targetSupport.webReason,
    osRuntimeStats: funcs.osRuntimeStats.attributes.targetSupport.webReason,
    powerInfo: hwFuncs.powerInfo.attributes.targetSupport.webReason,
  };

  buildThreeSlotPackage(workspace, {
    moduleName: 'platform',
    packageName: '@openfsn/ofsl-platform',
    entryName: 'Platform',
    typesName: 'PlatformTypes',
    idl: platformIdl,
  });
  buildThreeSlotPackage(workspace, {
    moduleName: 'hardware',
    packageName: '@openfsn/ofsl-hardware',
    entryName: 'Hardware',
    typesName: 'HardwareTypes',
    idl: hardwareIdl,
  });
  writeText(join(workspace, 'package.json'), JSON.stringify({ name: 'platform-signals-runtime-web-consumer', private: true, type: 'module' }));

  const unsupportedConsumer = join(workspace, 'consumer-signals-runtime-unsupported.ts');
  writeText(unsupportedConsumer, [
    'import type { OfslContext } from "@openfsn/ofsl-runtime";',
    'import { Runtime, SignalWatch } from "@openfsn/ofsl-platform";',
    'import { Power } from "@openfsn/ofsl-hardware";',
    '',
    'export async function callSignalsRuntimeUnsupported(ctx: OfslContext, existingWatch: SignalWatch) {',
    '  await SignalWatch.open(ctx, 1);',
    '  await existingWatch.next(ctx, 0);',
    '  await existingWatch.dispose();',
    '  await Runtime.osStats(ctx);',
    '  await Power.info(ctx);',
    '}',
    '',
  ].join('\n'));

  for (const condition of ['ofsl-web', 'browser']) {
    const diags = runConsumerTypeCheck(unsupportedConsumer, [condition]);
    const ts2684 = diags.filter((diag) => diag.code === 2684);
    assert.equal(
      ts2684.length,
      5,
      `${condition} 下 5 处 SignalWatch/Runtime/Power unsupported 调用必须全部触发 TS2684（实际 ${ts2684.length}）：\n${formatDiagnostics(diags)}`,
    );
    assert.equal(
      diags.length,
      5,
      `${condition} 下不得出现 TS2684 之外的类型错误：\n${formatDiagnostics(diags)}`,
    );

    const texts = ts2684.map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n'));
    assert.ok(texts[0].includes(expectedReasons.signalOpen), `SignalWatch.open 缺少 webReason：${texts[0]}`);
    assert.ok(texts[1].includes(expectedReasons.signalNext), `SignalWatch.next 缺少 webReason：${texts[1]}`);
    assert.ok(texts[2].includes(expectedReasons.signalClose), `SignalWatch.dispose 缺少 webReason：${texts[2]}`);
    assert.ok(texts[3].includes(expectedReasons.osRuntimeStats), `Runtime.osStats 缺少 webReason：${texts[3]}`);
    assert.ok(texts[4].includes(expectedReasons.powerInfo), `Power.info 缺少 webReason：${texts[4]}`);
  }

  for (const conditions of [[], ['openfsn-src']]) {
    const label = conditions.length === 0 ? 'default' : conditions[0];
    const diags = runConsumerTypeCheck(unsupportedConsumer, conditions);
    assert.equal(diags.length, 0, `${label} 条件下 SignalWatch/Runtime/Power 新增 API 必须 0 错误编译通过：\n${formatDiagnostics(diags)}`);
  }
});
