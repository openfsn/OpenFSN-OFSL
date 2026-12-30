// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1d-peripherals-and-platform
// hardware_peripherals（P012–P016 只读脱敏枚举）与 hardware P018 Battery.list 实机、权限拒止、WASM -5 兜底及 Web TS2684 负向编译测试。
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { decodeOfslCanonicalJson } from '../../packages/ofsl-runtime/dist/index.js';
import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveNativeTools } from '../../scripts/native/resolve-native-tools.mjs';
import { runMsvcCompile } from '../../scripts/native/run-with-vcvars.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { projectWebDeclarationTree } from '../../scripts/sdk/web-declaration-projection.mjs';
import { runTestProcess } from '../framework/run-test-process.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MAC_ADDRESS_RE = /(?:^|[^0-9A-Fa-f])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?:$|[^0-9A-Fa-f])/u;
const WIN_DEVICE_PATH_RE = /\\\\[?.]\\/u;

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function compileAndRunCppHarness(workspace, { label, sources, driverCode, extraLibs = [] }) {
  const driverPath = join(workspace, `${label}.cpp`);
  const exePath = join(workspace, process.platform === 'win32' ? `${label}.exe` : label);
  writeText(driverPath, driverCode);

  const includeDirs = [
    repoRoot,
    resolve(repoRoot, 'cpp/c_api'),
    resolve(repoRoot, 'cpp/runtime'),
    resolve(repoRoot, 'cpp/core/hardware_peripherals'),
    resolve(repoRoot, 'cpp/core/hardware'),
    resolve(repoRoot, 'cpp/core/ofstd'),
  ];

  if (process.platform === 'win32') {
    const tools = resolveNativeTools();
    const compileRes = runMsvcCompile({
      vcvars: tools.vcvars,
      cwd: workspace,
      sources: [...sources.map((s) => resolve(repoRoot, s)), driverPath],
      includeDirectories: includeDirs,
      output: exePath,
      linkLibraries: ['kernel32.lib', ...extraLibs],
      label: `hardwarePeripheralsAndBattery:${label}`,
      temporaryDirectory: workspace,
    });
    assert.equal(compileRes.status, 0, `${label} 编译失败：\n${compileRes.stderr || compileRes.stdout}`);
  } else {
    const compileArgs = [
      '-std=c++20',
      '-O1',
      ...includeDirs.map((dir) => `-I${dir}`),
      ...sources.map((s) => resolve(repoRoot, s)),
      driverPath,
      '-o',
      exePath,
    ];
    const compileRes = runTestProcess('c++', compileArgs, { cwd: workspace, encoding: 'utf8', timeout: 60_000 });
    assert.equal(compileRes.status, 0, `${label} 编译失败：\n${compileRes.stderr || compileRes.stdout}`);
  }

  const runRes = runTestProcess(exePath, [], { cwd: workspace, encoding: 'utf8', timeout: 30_000 });
  assert.equal(runRes.error, undefined, runRes.error?.message);
  assert.equal(runRes.status, 0, `${label} 运行失败 (exit=${runRes.status})：\n${runRes.stdout}\n${runRes.stderr}`);
  return runRes.stdout;
}

function extractMarkerJson(stdout, marker) {
  const prefix = `${marker}=`;
  const line = stdout.split(/\r?\n/u).find((item) => item.startsWith(prefix));
  assert.ok(line, `输出缺少标记 ${marker}：\n${stdout}`);
  return line.slice(prefix.length);
}

function assertNoSensitiveLeak(jsonText, label) {
  assert.equal(WIN_DEVICE_PATH_RE.test(jsonText), false, `${label} 不得包含原始设备接口路径：${jsonText}`);
  assert.equal(MAC_ADDRESS_RE.test(jsonText), false, `${label} 不得包含原始 MAC 地址：${jsonText}`);
  assert.equal(jsonText.includes('"serialNumber"'), false, `${label} 不得包含 serialNumber 字段`);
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
    compilerOptions: { rootDir: tsDir, outDir: jsDir, declarationDir: defaultTypesDir },
  });

  projectWebDeclarationTree({ defaultTypesDir, webTypesDir, unitIdls: [idl], rootUnit: moduleName });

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
      exports: { '.': makeEntry(rootEntry), './package.json': './package.json' },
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

test('用例 1：宿主机 Native 实测 P012–P016 外设只读脱敏枚举、P018 Battery.list 与权限拒止边界', {
  skip: process.platform !== 'win32' && process.platform !== 'linux',
  timeout: 120_000,
}, () => {
  const workspace = mkRepoTempDir(repoRoot, ['hardware-peripherals-battery'], 'native');
  writeText(join(workspace, 'README.md'), '归属：hardwarePeripheralsAndBattery.test.mjs 原生实测临时目录，结束自动清理。\n');
  try {
    const hostPalDir = process.platform === 'win32' ? 'windows' : 'linux';
    const driverCode = `
#include "hardware_peripherals_core.h"
#include "hardware_core.h"
#include "ofsn_context.h"
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

static ofsn_context_t* makeCtx(const char* permsJson) {
  ofsn_context_t* ctx = nullptr;
  const auto st = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permsJson), std::strlen(permsJson), &ctx);
  if (st != OFSN_OK || ctx == nullptr) std::abort();
  return ctx;
}

using QueryFn = ofsn_status_t (*)(const ofsn_context_t*, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

static bool callAndPrint(const char* label, QueryFn fn, const ofsn_context_t* ctx) {
  std::uint64_t needed = 0;
  if (fn(ctx, nullptr, 0, &needed) != OFSN_OK || needed == 0) {
    std::fprintf(stderr, "PROBE_FAILED %s needed=%llu\\n", label, static_cast<unsigned long long>(needed));
    return false;
  }
  std::uint8_t tiny[1]{};
  std::uint64_t tinyLen = 0;
  if (needed > 1 && fn(ctx, tiny, 1, &tinyLen) != OFSN_ERR_BUFFER_TOO_SMALL) {
    std::fprintf(stderr, "SMALL_BUF_NOT_REJECTED %s\\n", label);
    return false;
  }
  std::vector<std::uint8_t> buf(static_cast<std::size_t>(needed));
  std::uint64_t written = 0;
  const ofsn_status_t st = fn(ctx, buf.data(), buf.size(), &written);
  if (st != OFSN_OK || written != needed) {
    std::fprintf(stderr, "READ_FAILED %s st=%d\\n", label, static_cast<int>(st));
    return false;
  }
  std::string json(reinterpret_cast<const char*>(buf.data()), static_cast<std::size_t>(written));
  std::printf("%s=%s\\n", label, json.c_str());
  return true;
}

int main() {
  ofsn_context_t* emptyCtx = makeCtx("[]");
  ofsn_context_t* powerOnlyCtx = makeCtx("[\\"hardware.power.read\\"]");
  ofsn_context_t* periphOnlyCtx = makeCtx("[\\"hardware.peripherals.read\\"]");
  ofsn_context_t* fullCtx = makeCtx("[\\"hardware.peripherals.read\\",\\"hardware.power.read\\"]");

  std::uint64_t len = 0;
  // 缺权限与错权限严格返回 OFSN_ERR_PERMISSION_DENIED (-9)
  const QueryFn periphFns[5] = {
      ofsl::hardware_peripherals::listHidAndUsb,
      ofsl::hardware_peripherals::listAudioEndpoints,
      ofsl::hardware_peripherals::listVideoCaptureDevices,
      ofsl::hardware_peripherals::listSensors,
      ofsl::hardware_peripherals::listPeripheralSummary,
  };
  for (int i = 0; i < 5; ++i) {
    if (periphFns[i](nullptr, nullptr, 0, &len) != OFSN_ERR_PERMISSION_DENIED) return 10 + i;
    if (periphFns[i](emptyCtx, nullptr, 0, &len) != OFSN_ERR_PERMISSION_DENIED) return 20 + i;
    if (periphFns[i](powerOnlyCtx, nullptr, 0, &len) != OFSN_ERR_PERMISSION_DENIED) return 30 + i;
  }
  if (ofsl::hardware::batteryList(nullptr, nullptr, 0, &len) != OFSN_ERR_PERMISSION_DENIED) return 40;
  if (ofsl::hardware::batteryList(emptyCtx, nullptr, 0, &len) != OFSN_ERR_PERMISSION_DENIED) return 41;
  if (ofsl::hardware::batteryList(periphOnlyCtx, nullptr, 0, &len) != OFSN_ERR_PERMISSION_DENIED) return 42;

  if (!callAndPrint("HID_USB", ofsl::hardware_peripherals::listHidAndUsb, fullCtx)) return 50;
  if (!callAndPrint("AUDIO", ofsl::hardware_peripherals::listAudioEndpoints, fullCtx)) return 51;
  if (!callAndPrint("VIDEO", ofsl::hardware_peripherals::listVideoCaptureDevices, fullCtx)) return 52;
  if (!callAndPrint("SENSORS", ofsl::hardware_peripherals::listSensors, fullCtx)) return 53;
  if (!callAndPrint("SUMMARY", ofsl::hardware_peripherals::listPeripheralSummary, fullCtx)) return 54;
  if (!callAndPrint("BATTERIES", ofsl::hardware::batteryList, fullCtx)) return 55;

  ofsn_context_destroy(emptyCtx);
  ofsn_context_destroy(powerOnlyCtx);
  ofsn_context_destroy(periphOnlyCtx);
  ofsn_context_destroy(fullCtx);
  std::printf("HARDWARE_PERIPHERALS_AND_BATTERY_NATIVE_OK\\n");
  return 0;
}
`;

    const stdout = compileAndRunCppHarness(workspace, {
      label: 'periph_battery_native_test',
      sources: [
        'cpp/runtime/ofsn_runtime.cpp',
        'cpp/runtime/ofsn_context.cpp',
        'cpp/runtime/ofsn_debug.cpp',
        'cpp/core/hardware_peripherals/hardware_peripherals_core.cpp',
        `cpp/pal/hardware_peripherals/${hostPalDir}/hardware_peripherals_${hostPalDir}.cpp`,
        'cpp/core/hardware/battery_list_core.cpp',
        `cpp/pal/hardware/${hostPalDir}/hardware_battery_list_${hostPalDir}.cpp`,
      ],
      driverCode,
    });
    assert.match(stdout, /HARDWARE_PERIPHERALS_AND_BATTERY_NATIVE_OK/u);

    const periphIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/hardware_peripherals/hardware_peripherals.json'), 'utf8'));
    const hwIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/hardware/hardware.json'), 'utf8'));

    const checks = [
      ['HID_USB', 'HidUsbDeviceListResult', periphIdl.types],
      ['AUDIO', 'AudioEndpointListResult', periphIdl.types],
      ['VIDEO', 'VideoCaptureDeviceListResult', periphIdl.types],
      ['SENSORS', 'SensorListResult', periphIdl.types],
      ['SUMMARY', 'PeripheralSummaryResult', periphIdl.types],
    ];
    for (const [marker, typeName, types] of checks) {
      const rawJson = extractMarkerJson(stdout, marker);
      assertNoSensitiveLeak(rawJson, marker);
      const decoded = decodeOfslCanonicalJson({ type: typeName }, rawJson, { types, profile: 'v2' });
      assert.equal(typeof decoded, 'object');
      assert.notEqual(decoded, null);
    }

    const batteriesRaw = extractMarkerJson(stdout, 'BATTERIES');
    assertNoSensitiveLeak(batteriesRaw, 'BATTERIES');
    const batteries = decodeOfslCanonicalJson(
      { type: 'array', items: { type: 'BatteryInfo' } },
      batteriesRaw,
      { types: hwIdl.types, profile: 'v2' },
    );
    assert.equal(Array.isArray(batteries), true, 'batteryList 必须返回规范 BatteryInfo[] 数组');
    for (const slot of batteries) {
      assert.equal(typeof slot.id, 'string');
      assert.ok(slot.id.length > 0 && slot.id.length <= 32);
      assert.equal(typeof slot.present, 'boolean');
      assert.equal(typeof slot.charging, 'boolean');
      if (slot.levelPercent !== null) assert.ok(slot.levelPercent >= 0 && slot.levelPercent <= 100);
      if (slot.healthPercent !== null) assert.ok(slot.healthPercent >= 0 && slot.healthPercent <= 100);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});

test('用例 2：WASM PAL 返回 OFSN_ERR_NOT_SUPPORTED (-5) 且 macOS/Android/iOS PAL 返回诚实 degraded 空摘要', {
  skip: process.platform !== 'win32' && process.platform !== 'linux',
  timeout: 120_000,
}, () => {
  const workspace = mkRepoTempDir(repoRoot, ['hardware-peripherals-battery'], 'wasm-degraded');
  writeText(join(workspace, 'README.md'), '归属：hardwarePeripheralsAndBattery.test.mjs WASM/degraded PAL 验证目录，结束自动清理。\n');
  try {
    const wasmDriver = `
#include "hardware_peripherals_core.h"
#include "hardware_core.h"
#include "ofsn_context.h"
#include <cstdint>
#include <cstdio>
#include <cstring>

int main() {
  const char perms[] = "[\\"hardware.peripherals.read\\",\\"hardware.power.read\\"]";
  ofsn_context_t* ctx = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(perms), sizeof(perms) - 1, &ctx) != OFSN_OK) return 1;
  std::uint64_t len = 0;
  if (ofsl::hardware_peripherals::listHidAndUsb(ctx, nullptr, 0, &len) != OFSN_ERR_NOT_SUPPORTED) return 2;
  if (ofsl::hardware_peripherals::listAudioEndpoints(ctx, nullptr, 0, &len) != OFSN_ERR_NOT_SUPPORTED) return 3;
  if (ofsl::hardware_peripherals::listVideoCaptureDevices(ctx, nullptr, 0, &len) != OFSN_ERR_NOT_SUPPORTED) return 4;
  if (ofsl::hardware_peripherals::listSensors(ctx, nullptr, 0, &len) != OFSN_ERR_NOT_SUPPORTED) return 5;
  if (ofsl::hardware_peripherals::listPeripheralSummary(ctx, nullptr, 0, &len) != OFSN_ERR_NOT_SUPPORTED) return 6;
  if (ofsl::hardware::batteryList(ctx, nullptr, 0, &len) != OFSN_ERR_NOT_SUPPORTED) return 7;
  ofsn_context_destroy(ctx);
  std::printf("WASM_UNSUPPORTED_ALL_OK\\n");
  return 0;
}
`;
    const wasmOut = compileAndRunCppHarness(workspace, {
      label: 'periph_battery_wasm_pal_test',
      sources: [
        'cpp/runtime/ofsn_runtime.cpp',
        'cpp/runtime/ofsn_context.cpp',
        'cpp/runtime/ofsn_debug.cpp',
        'cpp/core/hardware_peripherals/hardware_peripherals_core.cpp',
        'cpp/pal/hardware_peripherals/wasm/hardware_peripherals_wasm.cpp',
        'cpp/core/hardware/battery_list_core.cpp',
        'cpp/pal/hardware/wasm/hardware_battery_list_wasm.cpp',
      ],
      driverCode: wasmDriver,
    });
    assert.match(wasmOut, /WASM_UNSUPPORTED_ALL_OK/u);

    const degradedDriver = `
#include "hardware_peripherals_core.h"
#include "hardware_core.h"
#include "ofsn_context.h"
#include <cstdint>
#include <cstdio>
#include <cstring>

int main() {
  const char perms[] = "[\\"hardware.peripherals.read\\",\\"hardware.power.read\\"]";
  ofsn_context_t* ctx = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(perms), sizeof(perms) - 1, &ctx) != OFSN_OK) return 1;
  std::uint8_t buf[512]{};
  std::uint64_t len = 0;
  if (ofsl::hardware_peripherals::listHidAndUsb(ctx, buf, sizeof(buf), &len) != OFSN_OK) return 2;
  if (ofsl::hardware_peripherals::listPeripheralSummary(ctx, buf, sizeof(buf), &len) != OFSN_OK) return 3;
  if (ofsl::hardware::batteryList(ctx, buf, sizeof(buf), &len) != OFSN_OK) return 4;
  if (len != 2 || std::memcmp(buf, "[]", 2) != 0) return 5;
  ofsn_context_destroy(ctx);
  std::printf("DEGRADED_PAL_OK\\n");
  return 0;
}
`;
    for (const host of ['macos', 'android', 'ios']) {
      const out = compileAndRunCppHarness(workspace, {
        label: `periph_battery_${host}_pal_test`,
        sources: [
          'cpp/runtime/ofsn_runtime.cpp',
          'cpp/runtime/ofsn_context.cpp',
          'cpp/runtime/ofsn_debug.cpp',
          'cpp/core/hardware_peripherals/hardware_peripherals_core.cpp',
          `cpp/pal/hardware_peripherals/${host}/hardware_peripherals_${host}.cpp`,
          'cpp/core/hardware/battery_list_core.cpp',
          `cpp/pal/hardware/${host}/hardware_battery_list_${host}.cpp`,
        ],
        driverCode: degradedDriver,
      });
      assert.match(out, /DEGRADED_PAL_OK/u);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});

test('用例 3：Web 类型槽 TS2684 负向编译（hardware_peripherals 全 5 方法 + hardware Power.listBatteries）', {
  timeout: 120_000,
}, () => {
  const workspace = mkRepoTempDir(repoRoot, ['hardware-peripherals-battery'], 'web-ts2684');
  writeText(join(workspace, 'README.md'), '归属：hardwarePeripheralsAndBattery.test.mjs Web TS2684 编译负测目录，结束自动清理。\n');
  try {
    const srcRuntime = resolve(repoRoot, 'packages/ofsl-runtime');
    const dstRuntime = join(workspace, 'node_modules/@openfsn/ofsl-runtime');
    mkdirSync(dstRuntime, { recursive: true });
    cpSync(join(srcRuntime, 'package.json'), join(dstRuntime, 'package.json'));
    cpSync(join(srcRuntime, 'dist'), join(dstRuntime, 'dist'), { recursive: true });

    const periphIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/hardware_peripherals/hardware_peripherals.json'), 'utf8'));
    const hwIdl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/hardware/hardware.json'), 'utf8'));

    buildModuleThreeSlotPackage(workspace, {
      moduleName: 'hardware_peripherals',
      packageName: '@openfsn/ofsl-hardware-peripherals',
      rootEntry: 'HardwarePeripherals',
      idl: periphIdl,
    });
    buildModuleThreeSlotPackage(workspace, {
      moduleName: 'hardware',
      packageName: '@openfsn/ofsl-hardware',
      rootEntry: 'Hardware',
      idl: hwIdl,
    });

    writeText(join(workspace, 'package.json'), JSON.stringify({ name: 'periph-web-negative-consumer', private: true, type: 'module' }));
    const consumerFile = join(workspace, 'consumer-peripherals-web-unsupported.ts');
    writeText(consumerFile, [
      'import type { OfslContext } from "@openfsn/ofsl-runtime";',
      'import { HardwarePeripherals } from "@openfsn/ofsl-hardware-peripherals";',
      'import { Power } from "@openfsn/ofsl-hardware";',
      '',
      'export async function callUnsupportedApis(ctx: OfslContext) {',
      '  await HardwarePeripherals.listHidAndUsb(ctx);',
      '  await HardwarePeripherals.listAudioEndpoints(ctx);',
      '  await HardwarePeripherals.listVideoCaptureDevices(ctx);',
      '  await HardwarePeripherals.listSensors(ctx);',
      '  await HardwarePeripherals.listPeripheralSummary(ctx);',
      '  await Power.listBatteries(ctx);',
      '}',
      '',
    ].join('\n'));

    const pFuncs = periphIdl.services.HardwarePeripherals.functions;
    const expectedReasons = [
      pFuncs.listHidAndUsb.attributes.targetSupport.webReason,
      pFuncs.listAudioEndpoints.attributes.targetSupport.webReason,
      pFuncs.listVideoCaptureDevices.attributes.targetSupport.webReason,
      pFuncs.listSensors.attributes.targetSupport.webReason,
      pFuncs.listPeripheralSummary.attributes.targetSupport.webReason,
      hwIdl.services.Hardware.functions.batteryList.attributes.targetSupport.webReason,
    ];

    for (const cond of ['ofsl-web', 'browser']) {
      const diags = runConsumerTypeCheck(consumerFile, [cond]);
      const ts2684 = diags.filter((d) => d.code === 2684);
      assert.equal(ts2684.length, 6, `${cond} 下必须精确触发 6 处 TS2684（实际 ${ts2684.length}）`);
      assert.equal(diags.length, 6, `${cond} 下不得存在 TS2684 之外的类型错误`);
      const texts = ts2684.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      for (let i = 0; i < expectedReasons.length; i += 1) {
        assert.ok(texts[i].includes(expectedReasons[i]), `${cond} 第 ${i + 1} 处缺少预期 webReason：${texts[i]}`);
      }
    }

    for (const conds of [[], ['openfsn-src']]) {
      const diags = runConsumerTypeCheck(consumerFile, conds);
      assert.equal(diags.length, 0, `${conds.length ? conds[0] : 'default'} 下必须 0 错误通过`);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});
