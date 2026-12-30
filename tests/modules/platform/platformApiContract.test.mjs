import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';

import { runGenerator } from '../../../scripts/generator/generate-from-idl.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..');
const sourcePath = 'ofsl/dsl/modules/platform/platform.ofsl.ts';
const tempRoot = resolve(repoRoot, 'temp');
const fixedContractOutputPaths = [
  'platform-p001-contract',
  'platform-p002-contract',
  'platform-p005-contract',
  'platform-p006-contract',
  'platform-p025-contract',
].map((name) => resolve(tempRoot, name));

function isPathAtOrBelow(parent, candidate) {
  const relativePath = relative(parent, candidate);
  return relativePath === ''
    || (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath));
}

function assertOwnedContractOutputRoot(root) {
  const resolvedRoot = realpathSync(root);
  const resolvedTempRoot = realpathSync(tempRoot);
  assert.ok(isPathAtOrBelow(resolvedTempRoot, resolvedRoot) && resolvedRoot !== resolvedTempRoot,
    'Platform contract 临时目录必须位于项目 temp 下，且不能是 temp 根目录');
  assert.ok(basename(resolvedRoot).startsWith('platform-api-contract-'),
    '只能清理本测试创建的 platform-api-contract 临时目录');

  for (const fixedPath of fixedContractOutputPaths) {
    const resolvedFixedPath = existsSync(fixedPath) ? realpathSync(fixedPath) : fixedPath;
    assert.ok(!isPathAtOrBelow(resolvedFixedPath, resolvedRoot)
      && !isPathAtOrBelow(resolvedRoot, resolvedFixedPath),
    `不得清理既有固定 Platform contract 目录：${resolvedFixedPath}`);
  }
  return resolvedRoot;
}

function createContractOutputRoot() {
  return mkdtempSync(resolve(tempRoot, 'platform-api-contract-'));
}

function removeContractOutputRoot(root) {
  rmSync(assertOwnedContractOutputRoot(root), { recursive: true, force: false });
}

const contractOutputRoot = createContractOutputRoot();
after(() => removeContractOutputRoot(contractOutputRoot));

function contractOutput(name) {
  assert.match(name, /^[a-z0-9-]+$/u);
  const output = resolve(contractOutputRoot, name);
  assert.ok(isPathAtOrBelow(contractOutputRoot, output) && output !== contractOutputRoot,
    `Platform contract case 输出必须独立位于本轮目录下：${output}`);
  return relative(repoRoot, output).split(sep).join('/');
}

const compileOutput = contractOutput('p002');
const hardwareSourcePath = 'ofsl/dsl/modules/hardware/hardware.ofsl.ts';
const expectedPlatformFunctions = [
  'runtimeInfo',
  'systemInfo',
  'capabilityList',
  'environmentReadVariable',
  'environmentInfo',
  'appDirectoryResolve',
  'processInfo',
  'ownerCleanup',
  'signalWatchOpen',
  'signalWatchNext',
  'signalWatchClose',
  'osRuntimeStats',
];
const expectedHardwareFunctions = [
  'ramInfo',
  'cpuList',
  'powerInfo',
  'batteryList',
  'inventory',
  'inventoryDeep',
  'integritySignals',
  'fingerprint',
  'identifierList',
];
const expectedPlatformTargetSupport = (webReason) => ({
  android: 'supported',
  ios: 'supported',
  linux: 'supported',
  macos: 'supported',
  web: 'degraded',
  webReason,
  windows: 'supported',
});

test('platform API contract 每次运行必须取得 temp 下互不相同的工作目录', () => {
  const first = createContractOutputRoot();
  const second = createContractOutputRoot();
  try {
    assert.notEqual(first, second);
    assert.ok(isPathAtOrBelow(realpathSync(tempRoot), realpathSync(first)));
    assert.ok(isPathAtOrBelow(realpathSync(tempRoot), realpathSync(second)));
  } finally {
    try {
      removeContractOutputRoot(second);
    } finally {
      removeContractOutputRoot(first);
    }
  }
});

function run(command, args) {
  return spawnSync(process.execPath, [command, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
}

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function assertCanonicalContextFirst(header, cSymbol) {
  const signatures = [...header.matchAll(new RegExp(`ofsn_status_t\\s+${cSymbol}\\s*\\(([^)]*)\\)\\s*;`, 'gu'))];
  assert.equal(signatures.length, 1, `${cSymbol} 必须只声明一次 canonical C ABI`);
  const signature = signatures[0];
  assert.match(signature[1], /^\s*const ofsn_context_t\*\s*context\s*,/u, `${cSymbol} 必须把 context 放在参数 0`);
  assert.doesNotMatch(header, /\bofsn_[A-Za-z0-9_]+_with_auth\b/u, 'platform C ABI 头不得保留并列 _with_auth 符号');
}

test('platform P002 Runtime.info 通过真实 Compiler 与 Generator 入口生成闭合契约', () => {
  mkdirSync(resolve(repoRoot, compileOutput), { recursive: true });
  const compile = run('scripts/compiler/compile-dsl.mjs', [
    sourcePath,
    '--profile',
    'v2',
    '--out-dir',
    compileOutput,
  ]);
  assert.equal(compile.status, 0, `P002 Compiler 必须成功：\n${outputOf(compile)}`);

  const idlPath = resolve(repoRoot, compileOutput, 'ofsl', 'idl', 'platform', 'platform.json');
  const irPath = resolve(repoRoot, compileOutput, 'ofsl', 'ir', 'platform', 'platform.ir.json');
  assert.ok(existsSync(idlPath), `缺少 P002 temp IDL：${idlPath}`);
  assert.ok(existsSync(irPath), `缺少 P002 temp IR：${irPath}`);
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const ir = JSON.parse(readFileSync(irPath, 'utf8'));
  assert.equal(ir.since, '2.2.0', 'P002 IR 必须锁定批准候选版本 2.2.0');
  const info = idl.services?.Platform?.functions?.runtimeInfo;
  assert.ok(info, 'IDL 必须包含 Platform.runtimeInfo');
  assert.deepEqual(
    Object.keys(idl.services.Platform.functions),
    expectedPlatformFunctions,
    'platform 拆分后必须保留核心查询与信号生命周期方法',
  );
  assert.deepEqual(info.params, [{
    name: 'query',
    type: { item: { type: 'QueryOptions' }, type: 'optional' },
  }]);
  assert.deepEqual(info.returns, { type: 'RuntimeInfoResult' });
  assert.deepEqual(info.attributes, {
    async: false,
    authorizationRoute: 'legacy_literal',
    requires: { all: ['platform.runtime.read'] },
    targetSupport: expectedPlatformTargetSupport('浏览器端仅提供 WASM 目标运行时只读摘要'),
    thread_safe: true,
  });
  assert.equal(info.publicOwner, 'platform.Runtime');
  assert.equal(info.publicSubject, 'runtime');
  assert.equal(info.publicVerb, 'info');
  assert.equal(info.publicMethod, 'info');
  assert.equal(info.cSymbol, 'ofsn_runtime_info');
  assert.equal(info.generatedCoreAnchor, 'ofsl::platform::runtimeInfo');

  const runtimeInfo = idl.types?.RuntimeInfo;
  assert.deepEqual(runtimeInfo?.fields, [
    { name: 'executionKind', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'processArchitecture', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'pointerBits', type: { item: { type: 'uint32' }, type: 'optional' } },
    { name: 'byteOrder', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'runtimeName', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'runtimeVersion', type: { item: { type: 'string' }, type: 'optional' } },
  ]);
  assert.deepEqual(idl.types?.RuntimeInfoResult?.fields, [
    { name: 'meta', type: { type: 'PlatformQueryMeta' } },
    { name: 'data', type: { type: 'RuntimeInfo' } },
  ]);
  assert.deepEqual(idl.types?.PlatformQueryMeta?.fields, [
    { name: 'source', type: { type: 'Source' } },
    { name: 'visibility', type: { type: 'Visibility' } },
    { name: 'observedAtUtc', type: { type: 'string' } },
    { name: 'ageMs', type: { type: 'uint32' } },
    { name: 'coverage', type: { type: 'Coverage' } },
    { name: 'issues', type: { items: { type: 'FieldIssue' }, type: 'array' } },
  ]);

  const generation = runGenerator({
    outputRoot: resolve(repoRoot, compileOutput),
    deliveryProfile: 'test_fixture',
    jobs: [{
      moduleName: 'platform',
      idlPath: `${compileOutput}/ofsl/idl/platform/platform.json`,
      sdkSurface: 'Platform',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      coreBinding: 'generated_core_anchor',
    }],
  });
  assert.deepEqual(generation.failures, [], `P002 Generator 必须成功：\n${generation.failures.join('\n')}`);
  const cApiPath = resolve(repoRoot, compileOutput, 'cpp', 'c_api', 'ofsn_platform.h');
  const tsPath = resolve(repoRoot, compileOutput, 'dist', 'ts', 'platform', 'Platform.ts');
  assert.ok(existsSync(cApiPath), 'Generator 必须生成 P002 C ABI 头');
  assert.ok(existsSync(tsPath), 'Generator 必须生成 P002 TypeScript SDK');
  assertCanonicalContextFirst(readFileSync(cApiPath, 'utf8'), 'ofsn_runtime_info');
  assert.match(readFileSync(tsPath, 'utf8'), /RuntimeInfoResult/);
});

test('platform P001 System.info 通过真实 Compiler 与 Generator 入口生成严格六字段契约', () => {
  const output = contractOutput('p001');
  mkdirSync(resolve(repoRoot, output), { recursive: true });
  const compile = run('scripts/compiler/compile-dsl.mjs', [
    sourcePath,
    '--profile',
    'v2',
    '--out-dir',
    output,
  ]);
  assert.equal(compile.status, 0, `P001 Compiler 必须成功：\n${outputOf(compile)}`);

  const idlPath = resolve(repoRoot, output, 'ofsl', 'idl', 'platform', 'platform.json');
  const irPath = resolve(repoRoot, output, 'ofsl', 'ir', 'platform', 'platform.ir.json');
  assert.ok(existsSync(idlPath), `缺少 P001 temp IDL：${idlPath}`);
  assert.ok(existsSync(irPath), `缺少 P001 temp IR：${irPath}`);
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const ir = JSON.parse(readFileSync(irPath, 'utf8'));
  assert.equal(ir.since, '2.2.0', 'P001 IR 必须锁定批准候选版本 2.2.0');

  const info = idl.services?.Platform?.functions?.systemInfo;
  assert.ok(info, 'IDL 必须包含 Platform.systemInfo');
  assert.deepEqual(Object.keys(idl.services.Platform.functions), expectedPlatformFunctions);
  assert.deepEqual(info.params, [{
    name: 'query',
    type: { item: { type: 'QueryOptions' }, type: 'optional' },
  }]);
  assert.deepEqual(info.returns, { type: 'SystemInfoResult' });
  assert.deepEqual(info.attributes, {
    async: false,
    authorizationRoute: 'legacy_literal',
    requires: { all: ['platform.system.read'] },
    targetSupport: expectedPlatformTargetSupport('浏览器沙箱无法采集宿主系统版本与内核信息，返回空摘要'),
    thread_safe: true,
  });
  assert.equal(info.publicOwner, 'platform.System');
  assert.equal(info.publicSubject, 'system');
  assert.equal(info.publicVerb, 'info');
  assert.equal(info.publicMethod, 'info');
  assert.equal(info.cSymbol, 'ofsn_system_info');
  assert.equal(info.generatedCoreAnchor, 'ofsl::platform::systemInfo');

  assert.deepEqual(idl.types?.SystemInfo?.fields, [
    { name: 'family', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'name', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'version', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'buildNumber', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'kernelName', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'kernelVersion', type: { item: { type: 'string' }, type: 'optional' } },
  ]);
  assert.deepEqual(idl.types?.SystemInfoResult?.fields, [
    { name: 'meta', type: { type: 'PlatformQueryMeta' } },
    { name: 'data', type: { type: 'SystemInfo' } },
  ]);

  const generation = runGenerator({
    outputRoot: resolve(repoRoot, output),
    deliveryProfile: 'test_fixture',
    jobs: [{
      moduleName: 'platform',
      idlPath: `${output}/ofsl/idl/platform/platform.json`,
      sdkSurface: 'Platform',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      coreBinding: 'generated_core_anchor',
    }],
  });
  assert.deepEqual(generation.failures, [], `P001 Generator 必须成功：\n${generation.failures.join('\n')}`);
  const cApiPath = resolve(repoRoot, output, 'cpp', 'c_api', 'ofsn_platform.h');
  const tsPath = resolve(repoRoot, output, 'dist', 'ts', 'platform', 'Platform.ts');
  assert.ok(existsSync(cApiPath), 'Generator 必须生成 P001 C ABI 头');
  assert.ok(existsSync(tsPath), 'Generator 必须生成 P001 TypeScript SDK');
  assertCanonicalContextFirst(readFileSync(cApiPath, 'utf8'), 'ofsn_system_info');
  assert.match(readFileSync(tsPath, 'utf8'), /SystemInfoResult/);
});

test('hardware P006 RAM.info 通过真实 Compiler 与 Generator 入口生成严格五字段契约', () => {
  const output = contractOutput('p006');
  mkdirSync(resolve(repoRoot, output), { recursive: true });
  const compile = run('scripts/compiler/compile-dsl.mjs', [
    hardwareSourcePath,
    '--profile',
    'v2',
    '--out-dir',
    output,
  ]);
  assert.equal(compile.status, 0, `P006 Compiler 必须成功：\n${outputOf(compile)}`);

  const idlPath = resolve(repoRoot, output, 'ofsl', 'idl', 'hardware', 'hardware.json');
  const irPath = resolve(repoRoot, output, 'ofsl', 'ir', 'hardware', 'hardware.ir.json');
  assert.ok(existsSync(idlPath), `缺少 P006 temp IDL：${idlPath}`);
  assert.ok(existsSync(irPath), `缺少 P006 temp IR：${irPath}`);
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const ir = JSON.parse(readFileSync(irPath, 'utf8'));
  assert.equal(ir.since, '2.2.0', 'P006 IR 必须锁定批准候选版本 2.2.0');

  const info = idl.services?.Hardware?.functions?.ramInfo;
  assert.ok(info, 'IDL 必须包含 Hardware.ramInfo');
  assert.deepEqual(Object.keys(idl.services.Hardware.functions), expectedHardwareFunctions);
  assert.deepEqual(info.params, [{
    name: 'query',
    type: { item: { type: 'QueryOptions' }, type: 'optional' },
  }]);
  assert.deepEqual(info.returns, { type: 'RAMInfoResult' });
  assert.deepEqual(info.attributes, {
    async: false,
    authorizationRoute: 'legacy_literal',
    requires: { all: ['hardware.ram.read'] },
    targetSupport: {
      android: 'degraded',
      androidReason: 'Android 无宿主桥接时仅返回 sysinfo 总内存，可用与物理容量字段保持空',
      ios: 'degraded',
      iosReason: 'iOS 沙箱限制下不暴露宿主物理内存细节，未接入桥接时返回空字段摘要',
      linux: 'supported',
      macos: 'supported',
      web: 'degraded',
      webReason: '浏览器端无法可靠读取宿主物理 RAM 与交换区容量，返回空字段摘要',
      windows: 'supported',
    },
    thread_safe: true,
  });
  assert.equal(info.publicOwner, 'hardware.RAM');
  assert.equal(info.publicSubject, 'ram');
  assert.equal(info.publicVerb, 'info');
  assert.equal(info.publicMethod, 'info');
  assert.equal(info.cSymbol, 'ofsn_ram_info');
  assert.equal(info.generatedCoreAnchor, 'ofsl::hardware::ramInfo');

  assert.deepEqual(idl.types?.RAMInfo?.fields, [
    { name: 'installedBytes', type: { item: { type: 'uint64' }, type: 'optional' } },
    { name: 'usableBytes', type: { item: { type: 'uint64' }, type: 'optional' } },
    { name: 'availableBytes', type: { item: { type: 'uint64' }, type: 'optional' } },
    { name: 'swapTotalBytes', type: { item: { type: 'uint64' }, type: 'optional' } },
    { name: 'swapFreeBytes', type: { item: { type: 'uint64' }, type: 'optional' } },
  ]);
  assert.deepEqual(idl.types?.RAMInfoResult?.fields, [
    { name: 'meta', type: { type: 'PlatformQueryMeta' } },
    { name: 'data', type: { type: 'RAMInfo' } },
  ]);

  const generation = runGenerator({
    outputRoot: resolve(repoRoot, output),
    deliveryProfile: 'test_fixture',
    jobs: [{
      moduleName: 'hardware',
      idlPath: `${output}/ofsl/idl/hardware/hardware.json`,
      sdkSurface: 'Hardware',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      coreBinding: 'generated_core_anchor',
    }],
  });
  assert.deepEqual(generation.failures, [], `P006 Generator 必须成功：\n${generation.failures.join('\n')}`);
  const cApiPath = resolve(repoRoot, output, 'cpp', 'c_api', 'ofsn_hardware.h');
  const tsPath = resolve(repoRoot, output, 'dist', 'ts', 'hardware', 'Hardware.ts');
  assert.ok(existsSync(cApiPath), 'Generator 必须生成 P006 C ABI 头');
  assert.ok(existsSync(tsPath), 'Generator 必须生成 P006 TypeScript SDK');
  assertCanonicalContextFirst(readFileSync(cApiPath, 'utf8'), 'ofsn_ram_info');
  assert.match(readFileSync(tsPath, 'utf8'), /RAMInfoResult/);
});

test('hardware P005 CPU.list 通过真实 Compiler 与 Generator 入口生成严格契约', () => {
  const output = contractOutput('p005');
  mkdirSync(resolve(repoRoot, output), { recursive: true });
  const compile = run('scripts/compiler/compile-dsl.mjs', [
    hardwareSourcePath,
    '--profile',
    'v2',
    '--out-dir',
    output,
  ]);
  assert.equal(compile.status, 0, `P005 Compiler 必须成功：\n${outputOf(compile)}`);

  const idlPath = resolve(repoRoot, output, 'ofsl', 'idl', 'hardware', 'hardware.json');
  const irPath = resolve(repoRoot, output, 'ofsl', 'ir', 'hardware', 'hardware.ir.json');
  assert.ok(existsSync(idlPath), `缺少 P005 temp IDL：${idlPath}`);
  assert.ok(existsSync(irPath), `缺少 P005 temp IR：${irPath}`);
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const ir = JSON.parse(readFileSync(irPath, 'utf8'));
  assert.equal(ir.since, '2.2.0', 'P005 IR 必须锁定批准候选版本 2.2.0');

  const cpuList = idl.services?.Hardware?.functions?.cpuList;
  assert.ok(cpuList, 'IDL 必须包含 Hardware.cpuList');
  assert.deepEqual(Object.keys(idl.services.Hardware.functions), expectedHardwareFunctions);
  assert.deepEqual(cpuList.params, [{
    name: 'options',
    type: { item: { type: 'ListOptions' }, type: 'optional' },
  }]);
  assert.deepEqual(cpuList.returns, { type: 'CPUListResult' });
  assert.deepEqual(cpuList.attributes, {
    async: false,
    authorizationRoute: 'legacy_literal',
    requires: { all: ['hardware.cpu.read'] },
    targetSupport: {
      android: 'supported',
      ios: 'degraded',
      iosReason: 'iOS 沙箱仅通过 sysctl 返回受限处理器摘要字段',
      linux: 'supported',
      macos: 'supported',
      web: 'unsupported',
      webReason: '浏览器端禁止推断宿主物理 CPU 列表，WASM PAL 返回不支持',
      windows: 'supported',
    },
    thread_safe: true,
  });
  assert.equal(cpuList.publicOwner, 'hardware.CPU');
  assert.equal(cpuList.publicSubject, 'cpu');
  assert.equal(cpuList.publicVerb, 'list');
  assert.equal(cpuList.publicMethod, 'list');
  assert.equal(cpuList.cSymbol, 'ofsn_cpu_list');
  assert.equal(cpuList.generatedCoreAnchor, 'ofsl::hardware::cpuList');

  assert.deepEqual(idl.types?.CPUInfo?.fields, [
    { name: 'manufacturer', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'model', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'architecture', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'physicalCores', type: { item: { type: 'uint32' }, type: 'optional' } },
    { name: 'logicalProcessors', type: { item: { type: 'uint32' }, type: 'optional' } },
    { name: 'baseFrequencyHz', type: { item: { type: 'uint64' }, type: 'optional' } },
    { name: 'maxFrequencyHz', type: { item: { type: 'uint64' }, type: 'optional' } },
    {
      name: 'caches',
      type: {
        item: { items: { type: 'CPUCache' }, type: 'array' },
        type: 'optional',
      },
    },
    {
      name: 'instructionSets',
      type: {
        item: { items: { type: 'string' }, type: 'array' },
        type: 'optional',
      },
    },
  ]);
  assert.deepEqual(idl.types?.CPUCache?.fields, [
    { name: 'level', type: { item: { type: 'uint32' }, type: 'optional' } },
    { name: 'sizeBytes', type: { item: { type: 'uint64' }, type: 'optional' } },
    { name: 'lineBytes', type: { item: { type: 'uint32' }, type: 'optional' } },
  ]);
  assert.deepEqual(idl.types?.CPUListResult?.fields, [
    { name: 'meta', type: { type: 'PlatformQueryMeta' } },
    { name: 'items', type: { items: { type: 'CPUInfo' }, type: 'array' } },
    { name: 'truncated', type: { type: 'bool' } },
    { name: 'totalCount', type: { item: { type: 'uint64' }, type: 'optional' } },
  ]);

  const generation = runGenerator({
    outputRoot: resolve(repoRoot, output),
    deliveryProfile: 'test_fixture',
    jobs: [{
      moduleName: 'hardware',
      idlPath: `${output}/ofsl/idl/hardware/hardware.json`,
      sdkSurface: 'Hardware',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      coreBinding: 'generated_core_anchor',
    }],
  });
  assert.deepEqual(generation.failures, [], `P005 Generator 必须成功：\n${generation.failures.join('\n')}`);
  const cApiPath = resolve(repoRoot, output, 'cpp', 'c_api', 'ofsn_hardware.h');
  const tsPath = resolve(repoRoot, output, 'dist', 'ts', 'hardware', 'Hardware.ts');
  assert.ok(existsSync(cApiPath), 'Generator 必须生成 P005 C ABI 头');
  assert.ok(existsSync(tsPath), 'Generator 必须生成 P005 TypeScript SDK');
  assertCanonicalContextFirst(readFileSync(cApiPath, 'utf8'), 'ofsn_cpu_list');
  assert.match(readFileSync(tsPath, 'utf8'), /CPUListResult/);
});

test('platform P025 Capability.list 通过真实 Compiler 与 Generator 入口生成严格契约', () => {
  const output = contractOutput('p025');
  mkdirSync(resolve(repoRoot, output), { recursive: true });
  const compile = run('scripts/compiler/compile-dsl.mjs', [
    sourcePath,
    '--profile',
    'v2',
    '--out-dir',
    output,
  ]);
  assert.equal(compile.status, 0, `P025 Compiler 必须成功：\n${outputOf(compile)}`);

  const idlPath = resolve(repoRoot, output, 'ofsl', 'idl', 'platform', 'platform.json');
  const irPath = resolve(repoRoot, output, 'ofsl', 'ir', 'platform', 'platform.ir.json');
  assert.ok(existsSync(idlPath), `缺少 P025 temp IDL：${idlPath}`);
  assert.ok(existsSync(irPath), `缺少 P025 temp IR：${irPath}`);
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const ir = JSON.parse(readFileSync(irPath, 'utf8'));
  assert.equal(ir.since, '2.2.0', 'P025 IR 必须锁定批准候选版本 2.2.0');

  const capabilityList = idl.services?.Platform?.functions?.capabilityList;
  assert.ok(capabilityList, 'IDL 必须包含 Platform.capabilityList');
  assert.deepEqual(Object.keys(idl.services.Platform.functions), expectedPlatformFunctions);
  assert.deepEqual(capabilityList.params, [
    {
      name: 'category',
      type: { item: { type: 'DeviceCategory' }, type: 'optional' },
    },
    {
      name: 'options',
      type: { item: { type: 'ListOptions' }, type: 'optional' },
    },
  ]);
  assert.deepEqual(capabilityList.returns, { type: 'CapabilityListResult' });
  assert.deepEqual(capabilityList.attributes, {
    async: false,
    authorizationRoute: 'legacy_literal',
    requires: { all: ['platform.capability.read'] },
    targetSupport: expectedPlatformTargetSupport('浏览器端仅枚举 Web 沙箱可见静态能力摘要'),
    thread_safe: true,
  });
  assert.equal(capabilityList.publicOwner, 'platform.Capability');
  assert.equal(capabilityList.publicSubject, 'capability');
  assert.equal(capabilityList.publicVerb, 'list');
  assert.equal(capabilityList.publicMethod, 'list');
  assert.equal(capabilityList.cSymbol, 'ofsn_capability_list');
  assert.equal(capabilityList.generatedCoreAnchor, 'ofsl::platform::capabilityList');

  assert.deepEqual(idl.types?.ListOptions?.fields, [
    { name: 'query', type: { item: { type: 'QueryOptions' }, type: 'optional' } },
    { name: 'maxItems', type: { type: 'uint32' } },
  ]);
  assert.deepEqual(idl.types?.DeviceCategory?.values, [
    { name: 'CPU', value: 1 },
    { name: 'RAM', value: 2 },
    { name: 'GPU', value: 3 },
    { name: 'DISPLAY', value: 4 },
    { name: 'DISK', value: 5 },
    { name: 'NETWORK', value: 6 },
    { name: 'INPUT', value: 7 },
    { name: 'AUDIO', value: 8 },
    { name: 'CAMERA', value: 9 },
    { name: 'SENSOR', value: 10 },
    { name: 'POWER', value: 11 },
    { name: 'BATTERY', value: 12 },
    { name: 'OTHER', value: 13 },
  ]);
  assert.deepEqual(idl.types?.CapabilityInfo?.fields, [
    { name: 'category', type: { type: 'DeviceCategory' } },
    { name: 'name', type: { type: 'string' } },
    { name: 'available', type: { type: 'bool' } },
    { name: 'source', type: { type: 'Source' } },
    { name: 'reason', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'version', type: { item: { type: 'string' }, type: 'optional' } },
    { name: 'requiresPermission', type: { item: { type: 'bool' }, type: 'optional' } },
    { name: 'notes', type: { item: { type: 'string' }, type: 'optional' } },
  ]);
  assert.deepEqual(idl.types?.CapabilityListResult?.fields, [
    { name: 'meta', type: { type: 'PlatformQueryMeta' } },
    { name: 'items', type: { items: { type: 'CapabilityInfo' }, type: 'array' } },
    { name: 'truncated', type: { type: 'bool' } },
    { name: 'totalCount', type: { item: { type: 'uint64' }, type: 'optional' } },
  ]);

  const generation = runGenerator({
    outputRoot: resolve(repoRoot, output),
    deliveryProfile: 'test_fixture',
    jobs: [{
      moduleName: 'platform',
      idlPath: `${output}/ofsl/idl/platform/platform.json`,
      sdkSurface: 'Platform',
      sdkTargetIds: ['ts', 'cpp_sdk'],
      coreBinding: 'generated_core_anchor',
    }],
  });
  assert.deepEqual(generation.failures, [], `P025 Generator 必须成功：\n${generation.failures.join('\n')}`);
  const cApiPath = resolve(repoRoot, output, 'cpp', 'c_api', 'ofsn_platform.h');
  const tsPath = resolve(repoRoot, output, 'dist', 'ts', 'platform', 'Platform.ts');
  assert.ok(existsSync(cApiPath), 'Generator 必须生成 P025 C ABI 头');
  assert.ok(existsSync(tsPath), 'Generator 必须生成 P025 TypeScript SDK');
  assertCanonicalContextFirst(readFileSync(cApiPath, 'utf8'), 'ofsn_capability_list');
  assert.match(readFileSync(tsPath, 'utf8'), /CapabilityListResult/);
});

test('platform registry 必须登记 active platform profile 且复用 closed verb registry', () => {
  const registryPath = resolve(repoRoot, 'ofsl', 'registry', 'modules.json');
  const publicSurfacePath = resolve(repoRoot, 'ofsl', 'registry', 'v2-public-surface.json');
  assert.ok(existsSync(registryPath), '缺少 modules.json');
  assert.ok(existsSync(publicSurfacePath), '缺少 v2-public-surface.json');
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const surface = JSON.parse(readFileSync(publicSurfacePath, 'utf8'));
  assert.deepEqual(registry.modules?.platform, {
    contractKind: 'module',
    coreBinding: 'generated_core_anchor',
    binaryUnit: 'ofsl_platform',
    idl: 'ofsl/idl/platform/platform.json',
    sdkSurface: 'Platform',
    sdkTargets: ['ts', 'cpp_sdk'],
    matrix: {
      tier1: ['wasm', 'cpp'],
      tier2: [],
      suites: ['platform-runtime', 'platform-system', 'platform-ram', 'platform-cpu', 'platform-capability'],
      vectorCoverage: 'not_applicable',
    },
    build: {
      wasm: 'scripts/wasm/build-module-wasm.mjs',
      native: 'scripts/native/build-module-native.mjs',
    },
  });
  assert.equal(surface.registryVersion, '2.0.0');
  assert.equal(surface.closedVerbs.includes('info'), true, 'info 必须来自既有 closed verb registry');
  assert.equal(surface.closedVerbs.includes('runtime'), false, '不得把 subject 当作 verb 注册');
});

test('platform P005 matrix 必须覆盖权限优先级、WASM不支持与五种 Native 宿主成功结果', () => {
  const vectorPath = resolve(repoRoot, 'tests', 'modules', 'platform', 'vectors', 'platform-cpu.json');
  assert.ok(existsSync(vectorPath), `缺少 P005 CPU matrix vector：${vectorPath}`);
  const vectors = JSON.parse(readFileSync(vectorPath, 'utf8'));
  assert.deepEqual(vectors.map((vector) => vector.id), [
    'cpu-list-missing-auth',
    'cpu-list-wrong-scope',
    'cpu-list-missing-auth-invalid-max-items',
    'cpu-list-invalid-max-items',
    'cpu-list-wasm-not-supported',
    'cpu-list-cpp-windows-success',
    'cpu-list-cpp-linux-success',
    'cpu-list-cpp-macos-success',
    'cpu-list-cpp-android-success',
    'cpu-list-cpp-ios-success',
  ]);

  const priority = vectors.find((vector) => vector.id === 'cpu-list-missing-auth-invalid-max-items');
  assert.deepEqual(priority.context?.permissions, []);
  assert.equal(priority.input?.args?.options?.maxItems, 0);
  assert.equal(priority.expect?.error?.code, -9, '缺权必须优先于非法 maxItems 返回 -9');

  const wasm = vectors.find((vector) => vector.id === 'cpu-list-wasm-not-supported');
  assert.deepEqual(wasm.adapters, ['wasm']);
  assert.deepEqual(wasm.hosts, ['web']);
  assert.equal(wasm.expect?.error?.code, -5);

  const nativeSources = new Map([
    ['windows', 1], ['linux', 2], ['macos', 3], ['android', 5], ['ios', 4],
  ]);
  for (const [host, source] of nativeSources) {
    const vector = vectors.find((item) => item.id === `cpu-list-cpp-${host}-success`);
    assert.deepEqual(vector?.adapters, ['cpp']);
    assert.deepEqual(vector?.hosts, [host]);
    assert.equal(vector?.expect?.json?.meta?.source, source);
    assert.equal(vector?.expect?.json?.meta?.coverage, 2);
    assert.equal(vector?.expect?.json?.items?.$type, 'array');
    assert.equal(vector?.expect?.json?.totalCount?.$regex, '^[1-9][0-9]*$');
  }
});

test('platform required matrix 行必须完整声明五种 Native 宿主与三种 Web 浏览器', () => {
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'tests/modules/platform/matrix.manifest.json'), 'utf8'));
  assert.deepEqual(manifest.requiredEvidenceRows, [
    { id: 'platform-native-windows', host: 'windows', adapter: 'cpp' },
    { id: 'platform-native-linux', host: 'linux', adapter: 'cpp' },
    { id: 'platform-native-macos', host: 'macos', adapter: 'cpp' },
    { id: 'platform-native-android', host: 'android', adapter: 'cpp' },
    { id: 'platform-native-ios', host: 'ios', adapter: 'cpp' },
    { id: 'platform-web-chromium', host: 'web', browser: 'chromium', adapter: 'wasm' },
    { id: 'platform-web-firefox', host: 'web', browser: 'firefox', adapter: 'wasm' },
    { id: 'platform-web-webkit', host: 'web', browser: 'webkit', adapter: 'wasm' },
  ]);
});

test('platform P006 matrix 必须证明权限优先于非法 maxAge 且拒绝空 issue message', () => {
  const vectorPath = resolve(repoRoot, 'tests', 'modules', 'platform', 'vectors', 'platform-ram.json');
  assert.ok(existsSync(vectorPath), `缺少 P006 RAM matrix vector：${vectorPath}`);
  const vectors = JSON.parse(readFileSync(vectorPath, 'utf8'));
  const precedence = vectors.find((vector) => vector.id === 'ram-info-missing-auth-invalid-max-age');
  assert.ok(precedence, 'P006 必须包含缺权与非法 maxAge 同时出现的优先级向量');
  assert.deepEqual(precedence.context?.permissions, []);
  assert.equal(precedence.input?.args?.query?.maxAgeMs, 60001);
  assert.equal(precedence.expect?.error?.code, -9, '缺权必须优先于非法参数返回 -9');

  const wasm = vectors.find((vector) => vector.id === 'ram-info-wasm-success');
  assert.ok(wasm, '缺少 P006 WASM 成功向量');
  for (const issue of wasm.expect?.json?.meta?.issues ?? []) {
    assert.deepEqual(issue.message, { $type: 'string', $regex: '.+' }, 'WASM issue message 不得为空');
  }
});

test('platform P025 matrix 必须覆盖权限优先级、枚举边界与默认二十五项结果', () => {
  const vectorPath = resolve(repoRoot, 'tests', 'modules', 'platform', 'vectors', 'platform-capability.json');
  assert.ok(existsSync(vectorPath), `缺少 P025 Capability matrix vector：${vectorPath}`);
  const vectors = JSON.parse(readFileSync(vectorPath, 'utf8'));
  const expectedIds = [
    'capability-list-missing-auth',
    'capability-list-wrong-scope',
    'capability-list-missing-auth-invalid-max-items',
    'capability-list-invalid-max-items',
    'capability-list-invalid-category',
    'capability-list-wasm-success-default-25',
    'capability-list-cpp-windows-success-default-25',
    'capability-list-cpp-linux-cpu-available',
    'capability-list-cpp-macos-cpu-available',
    'capability-list-cpp-android-cpu-available',
    'capability-list-cpp-ios-cpu-available',
    'capability-list-wasm-filter-ram',
    'capability-list-wasm-truncate-one',
  ];
  assert.deepEqual(vectors.map((vector) => vector.id), expectedIds);

  const missingAuthPriority = vectors.find((vector) => vector.id === 'capability-list-missing-auth-invalid-max-items');
  assert.deepEqual(missingAuthPriority.context?.permissions, []);
  assert.equal(missingAuthPriority.input?.args?.options?.maxItems, 0);
  assert.equal(missingAuthPriority.expect?.error?.code, -9, '缺权必须优先于非法 maxItems 返回 -9');

  const invalidCategory = vectors.find((vector) => vector.id === 'capability-list-invalid-category');
  assert.equal(invalidCategory.input?.args?.category, 14);
  assert.equal(invalidCategory.expect?.error?.code, -2, '授权后未知 DeviceCategory 必须返回 -2');

  const expectedRows = [
    { category: 13, name: 'platform.System.info', available: true },
    { category: 13, name: 'platform.Runtime.info', available: true },
    { category: 13, name: 'platform.Machine.info', available: false },
    { category: 13, name: 'platform.Firmware.info', available: false },
    { category: 1, name: 'platform.CPU.list', available: false },
    { category: 2, name: 'platform.RAM.info', available: true },
    { category: 2, name: 'platform.RAM.listModules', available: false },
    { category: 3, name: 'platform.GPU.list', available: false },
    { category: 4, name: 'platform.Display.list', available: false },
    { category: 5, name: 'platform.Disk.list', available: false },
    { category: 6, name: 'platform.NetworkAdapter.list', available: false },
    { category: 7, name: 'platform.InputDevice.list', available: false },
    { category: 13, name: 'platform.Peripheral.list', available: false },
    { category: 8, name: 'platform.AudioDevice.list', available: false },
    { category: 9, name: 'platform.Camera.list', available: false },
    { category: 10, name: 'platform.Sensor.list', available: false },
    { category: 11, name: 'platform.Power.info', available: false },
    { category: 12, name: 'platform.Battery.list', available: false },
    { category: 13, name: 'platform.Environment.info', available: false },
    { category: 13, name: 'platform.Environment.readVariable', available: false },
    { category: 13, name: 'platform.Process.info', available: false },
    { category: 13, name: 'platform.Process.readArguments', available: false },
    { category: 13, name: 'platform.Process.readWorkingDirectory', available: false },
    { category: 13, name: 'platform.Identifier.list', available: false },
    { category: 13, name: 'platform.Capability.list', available: true },
  ];
  for (const id of ['capability-list-wasm-success-default-25', 'capability-list-cpp-windows-success-default-25']) {
    const vector = vectors.find((item) => item.id === id);
    const expectedHostRows = id.startsWith('capability-list-wasm-')
      ? expectedRows
      : expectedRows.map((row) => (row.name === 'platform.CPU.list' || row.name === 'platform.Environment.readVariable')
        ? { ...row, available: true }
        : row);
    assert.equal(vector.expect?.json?.items?.length, 25, `${id} 必须断言默认二十五项`);
    assert.deepEqual(
      vector.expect.json.items.map(({ category, name, available }) => ({ category, name, available })),
      expectedHostRows,
      `${id} 必须锁定完整 capability Owner.method、category、available 顺序`,
    );
    const expectedSource = id.startsWith('capability-list-wasm-') ? 6 : 1;
    assert.ok(vector.expect.json.items.every((item) => item.source === expectedSource));
    assert.equal(vector.expect?.json?.truncated, false);
    assert.equal(vector.expect?.json?.totalCount, '25');
    assert.equal(vector.expect?.json?.meta?.ageMs, 0);
  }

  for (const [host, source] of new Map([['linux', 2], ['macos', 3], ['android', 5], ['ios', 4]])) {
    const vector = vectors.find((item) => item.id === `capability-list-cpp-${host}-cpu-available`);
    assert.deepEqual(vector?.hosts, [host]);
    assert.deepEqual(vector?.adapters, ['cpp']);
    assert.deepEqual(vector?.expect?.json?.items, [{
      category: 1,
      name: 'platform.CPU.list',
      available: true,
      source,
    }]);
  }

  const filtered = vectors.find((vector) => vector.id === 'capability-list-wasm-filter-ram');
  assert.equal(filtered.input?.args?.category, 2);
  assert.deepEqual(filtered.expect?.json?.items?.map((item) => item.name), [
    'platform.RAM.info',
    'platform.RAM.listModules',
  ]);

  const truncated = vectors.find((vector) => vector.id === 'capability-list-wasm-truncate-one');
  assert.equal(truncated.input?.args?.options?.maxItems, 1);
  assert.equal(truncated.expect?.json?.items?.length, 1);
  assert.equal(truncated.expect?.json?.truncated, true);
  assert.equal(truncated.expect?.json?.totalCount, '25');
  assert.equal(truncated.expect?.json?.meta?.coverage, 2);
  assert.deepEqual(truncated.expect?.json?.meta?.issues, [{
    field: 'items',
    code: 0,
    reason: 5,
    severity: 1,
    message: { $type: 'string', $regex: '.+' },
  }]);
});
