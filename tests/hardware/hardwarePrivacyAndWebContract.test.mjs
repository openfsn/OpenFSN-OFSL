// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
// v2.21 iOS PrivacyInfo.xcprivacy 隐私清单校验，以及 hardware 5 个新 Web unsupported API TS2684 负向编译与 device_identity 双槽 0 错误编译测试。
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { projectWebDeclarationTree } from '../../scripts/sdk/web-declaration-projection.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function buildModuleThreeSlotPackage(workspace, { moduleName, packageName, rootEntry, idl }) {
  const genOutRoot = join(workspace, `gen-${moduleName}`);
  const genRoot = join(genOutRoot, 'gen');
  const genRes = runGenerator({
    moduleName,
    outputRoot: genOutRoot,
    generatedRoot: genRoot,
    outputTarget: 'web',
  });
  assert.deepEqual(genRes.failures, [], `${moduleName} Web IDL 生成失败：${genRes.failures.join('; ')}`);

  const pkgRoot = join(workspace, 'node_modules', packageName);
  const tsDir = join(pkgRoot, 'ts');
  const jsDir = join(pkgRoot, 'js');
  const defaultTypesDir = join(pkgRoot, 'types/default');
  const webTypesDir = join(pkgRoot, 'types/web');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(defaultTypesDir, { recursive: true });

  cpSync(join(genRoot, 'ts', moduleName), tsDir, { recursive: true });

  const batch = createTypeScriptCompilationBatch({ typescriptApi: ts });
  compileTypeScriptProject({
    tsconfigPath: join(tsDir, 'tsconfig.json'),
    typescriptApi: ts,
    compilationBatch: batch,
    compilerOptions: {
      rootDir: tsDir,
      outDir: jsDir,
      declarationDir: defaultTypesDir,
    },
  });

  const projection = projectWebDeclarationTree({
    defaultTypesDir,
    webTypesDir,
    unitIdls: [idl],
    rootUnit: moduleName,
  });

  const makeEntry = (stem) => ({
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
        '.': makeEntry(rootEntry),
        './package.json': './package.json',
      },
    }, null, 2)}\n`,
  );

  return { pkgRoot, projection };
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

test('用例 1：校验 iOS PrivacyInfo.xcprivacy 存在、UTF-8 无 BOM 及必填 Apple 隐私键与 Required Reason Code', () => {
  const manifestPath = resolve(repoRoot, 'cpp/pal/hardware/ios/PrivacyInfo.xcprivacy');
  assert.equal(existsSync(manifestPath), true, `缺少 iOS 隐私清单：${manifestPath}`);

  const rawBytes = readFileSync(manifestPath);
  const hasBom = rawBytes.length >= 3 && rawBytes[0] === 0xEF && rawBytes[1] === 0xBB && rawBytes[2] === 0xBF;
  assert.equal(hasBom, false, 'PrivacyInfo.xcprivacy 必须为 UTF-8 无 BOM');

  const text = rawBytes.toString('utf8');
  assert.match(text, /^<\?xml version="1\.0" encoding="UTF-8"\?>/u, '必须声明 UTF-8 XML 头');
  assert.match(text, /<plist version="1\.0">/u, '必须包含有效 plist 根节点');
  assert.match(text, /<key>NSPrivacyTracking<\/key>\s*<false\/>/u, 'NSPrivacyTracking 必须显式为 false');
  assert.match(text, /<key>NSPrivacyCollectedDataTypes<\/key>/u, '必须声明 NSPrivacyCollectedDataTypes');
  assert.match(text, /NSPrivacyCollectedDataTypeDeviceID/u, '必须声明 DeviceID 数据类型条目');
  assert.match(text, /<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<false\/>/u, 'DeviceID 不得关联用户身份');
  assert.match(text, /<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\/>/u, 'DeviceID 不得用于广告追踪');
  assert.match(text, /<key>NSPrivacyAccessedAPITypes<\/key>/u, '必须声明 NSPrivacyAccessedAPITypes');
  assert.match(text, /NSPrivacyAccessedAPICategorySystemBootTime/u, '必须声明 SystemBootTime Required Reason API');
  assert.match(text, /<string>35F9\.1<\/string>/u, '必须包含合法 Apple Required Reason Code (35F9.1)');
});

test('用例 2：hardware 5 个新 Web unsupported API 触发精确 TS2684，device_identity 在 default/web 双槽 0 错误通过', {
  timeout: 120_000,
}, () => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  const workspace = mkRepoTempDir(repoRoot, ['hardware-v221'], 'web-ts-contract');
  writeText(
    join(workspace, 'README.md'),
    '# v2.21 hardware/device_identity Web 类型槽编译检验临时目录\n\n归属：hardwarePrivacyAndWebContract.test.mjs，结束自动清理。\n',
  );

  try {
    const srcRuntime = resolve(repoRoot, 'packages/ofsl-runtime');
    const dstRuntime = join(workspace, 'node_modules/@openfsn/ofsl-runtime');
    mkdirSync(dstRuntime, { recursive: true });
    cpSync(join(srcRuntime, 'package.json'), join(dstRuntime, 'package.json'));
    cpSync(join(srcRuntime, 'dist'), join(dstRuntime, 'dist'), { recursive: true });

    const hwIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/hardware/hardware.json'), 'utf8'));
    const diIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/device_identity/device_identity.json'), 'utf8'));

    const hwBuild = buildModuleThreeSlotPackage(workspace, {
      moduleName: 'hardware',
      packageName: '@openfsn/ofsl-hardware',
      rootEntry: 'Hardware',
      idl: hwIdl,
    });
    const diBuild = buildModuleThreeSlotPackage(workspace, {
      moduleName: 'device_identity',
      packageName: '@openfsn/ofsl-device-identity',
      rootEntry: 'DeviceIdentity',
      idl: diIdl,
    });

    assert.ok(hwBuild.projection.transformedFiles >= 5, 'hardware Web 投影必须覆盖 Hardware 与 Identifier 声明文件');
    assert.equal(diBuild.projection.transformedFiles, 0, '纯计算 device_identity 不得注入任何 OfslWebUnsupported 约束');
    assert.equal(
      readFileSync(join(diBuild.pkgRoot, 'types/web/owners/DeviceIdentity.d.ts'), 'utf8').includes('OfslWebUnsupported'),
      false,
      'DeviceIdentity.d.ts 在 Web 槽必须保持纯净无品牌约束',
    );

    writeText(
      join(workspace, 'package.json'),
      JSON.stringify({ name: 'hardware-v221-web-consumer', private: true, type: 'module' }),
    );

    // 2A. hardware 5 个新 Web unsupported API 负向编译消费者（附带 RAM.info Web 降级放行与工具类型保留）
    const hwConsumer = join(workspace, 'consumer-hardware-web-unsupported.ts');
    writeText(hwConsumer, [
      'import type { OfslContext } from "@openfsn/ofsl-runtime";',
      'import { Hardware, Identifier, IdentifierKind, RAM } from "@openfsn/ofsl-hardware";',
      '',
      'type FingerprintParams = Parameters<typeof Hardware.fingerprint>;',
      'type InventoryReturn = ReturnType<typeof Hardware.inventory>;',
      '',
      'export async function callHardwareUnsupported(',
      '  ctx: OfslContext,',
      '  paramsCheck: FingerprintParams,',
      '  returnCheck: InventoryReturn,',
      ') {',
      '  void paramsCheck;',
      '  void returnCheck;',
      '  const salt = new Uint8Array(32);',
      '  // RAM.info 为 Web degraded（非 unsupported），必须 0 错误放行',
      '  await RAM.info(ctx, null);',
      '  // 以下 5 处 v2.21 新增 Web unsupported API 必须精确触发 TS2684',
      '  await Hardware.inventory(ctx, null);',
      '  await Hardware.inventoryDeep(ctx, null);',
      '  await Hardware.integritySignals(ctx, null);',
      '  await Hardware.fingerprint(ctx, salt, null);',
      '  await Identifier.list(ctx, [IdentifierKind.OS_MACHINE_ID], null);',
      '}',
      '',
    ].join('\n'));

    const hwFuncs = hwIdl.services.Hardware.functions;
    const expectedReasons = [
      hwFuncs.inventory.attributes.targetSupport.webReason,
      hwFuncs.inventoryDeep.attributes.targetSupport.webReason,
      hwFuncs.integritySignals.attributes.targetSupport.webReason,
      hwFuncs.fingerprint.attributes.targetSupport.webReason,
      hwFuncs.identifierList.attributes.targetSupport.webReason,
    ];

    for (const condition of ['ofsl-web', 'browser']) {
      const diags = runConsumerTypeCheck(hwConsumer, [condition]);
      const ts2684 = diags.filter((diag) => diag.code === 2684);
      assert.equal(
        ts2684.length,
        5,
        `${condition} 下 hardware 5 个新 API 必须精确触发 5 处 TS2684（实际 ${ts2684.length}）：\n${formatDiagnostics(diags)}`,
      );
      assert.equal(
        diags.length,
        5,
        `${condition} 下不得出现 TS2684 之外的类型错误：\n${formatDiagnostics(diags)}`,
      );
      const texts = ts2684.map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n'));
      for (let i = 0; i < expectedReasons.length; i += 1) {
        assert.ok(texts[i].includes('不支持 Web 目标：'), `${condition} 第 ${i + 1} 处缺少不支持提示：${texts[i]}`);
        assert.ok(texts[i].includes(expectedReasons[i]), `${condition} 第 ${i + 1} 处缺少 webReason：${texts[i]}`);
      }
    }

    for (const conditions of [[], ['openfsn-src']]) {
      const label = conditions.length === 0 ? 'default' : conditions[0];
      const diags = runConsumerTypeCheck(hwConsumer, conditions);
      assert.equal(diags.length, 0, `${label} 条件下 hardware 5 个新 API 必须 0 错误通过：\n${formatDiagnostics(diags)}`);
    }

    // 2B. device_identity 纯计算模块在 default / openfsn-src / ofsl-web / browser 全槽位 0 错误通过
    const diConsumer = join(workspace, 'consumer-device-identity-dual-slot.ts');
    writeText(diConsumer, [
      'import {',
      '  DeviceIdentity,',
      '  FingerprintConfidence,',
      '  HardwareComponentKind,',
      '  type DeviceIdentityComparePolicy,',
      '  type HardwareFingerprintSnapshot,',
      '} from "@openfsn/ofsl-device-identity";',
      '',
      'export async function callDeviceIdentity() {',
      '  const snap: HardwareFingerprintSnapshot = {',
      '    schemaVersion: "ofsl.fp.v1",',
      '    blacklistVersion: "2026.12.v1",',
      '    confidence: FingerprintConfidence.HIGH,',
      '    insufficientEntropy: false,',
      '    uniqueSignalCount: 2,',
      '    totalWeight: 45,',
      '    tpmAvailable: false,',
      '    tpmRateLimited: false,',
      '    componentDigests: [',
      '      {',
      '        kind: HardwareComponentKind.SYSTEM_SERIAL,',
      '        digestHex: "1".repeat(64),',
      '        weight: 25,',
      '        uniqueSignal: true,',
      '        degraded: false,',
      '        sourceTag: "smbios",',
      '      },',
      '    ],',
      '  };',
      '  const policy: DeviceIdentityComparePolicy = {',
      '    minMatchScorePermille: 700,',
      '    minMatchedUniqueSignals: 1,',
      '    requireTpmMatchIfPresent: true,',
      '    allowDegradedFallback: false,',
      '    maxChangedComponents: null,',
      '  };',
      '  const assessment = await DeviceIdentity.evaluate(snap);',
      '  const cmpDefault = await DeviceIdentity.compare(snap, snap, null);',
      '  const cmpPolicy = await DeviceIdentity.compare(snap, snap, policy);',
      '  return { assessment, cmpDefault, cmpPolicy };',
      '}',
      '',
    ].join('\n'));

    for (const conditions of [[], ['openfsn-src'], ['ofsl-web'], ['browser']]) {
      const label = conditions.length === 0 ? 'default' : conditions[0];
      const diags = runConsumerTypeCheck(diConsumer, conditions);
      assert.equal(
        diags.length,
        0,
        `${label} 条件下 device_identity.evaluate/compare 必须 0 错误通过：\n${formatDiagnostics(diags)}`,
      );
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});
