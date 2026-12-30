import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const palRoot = resolve(root, 'cpp/pal/platform');

const hosts = Object.freeze([
  { name: 'windows', source: 'WINDOWS', className: 'Windows', cmakeKey: 'NATIVE_WINDOWS' },
  { name: 'linux', source: 'LINUX', className: 'Linux', cmakeKey: 'NATIVE_LINUX' },
  { name: 'macos', source: 'MACOS', className: 'MacOS', cmakeKey: 'NATIVE_MACOS' },
  { name: 'android', source: 'ANDROID', className: 'Android', cmakeKey: 'NATIVE_ANDROID' },
  { name: 'ios', source: 'IOS', className: 'IOS', cmakeKey: 'NATIVE_IOS' },
  { name: 'wasm', source: 'WEB', className: 'Wasm', cmakeKey: 'WASM' },
]);

const nativeHosts = hosts.filter((host) => host.name !== 'wasm');

function read(relativePath) {
  return readFileSync(resolve(root, relativePath), 'utf8');
}

function readCmakeSourceBlock(cmake, cmakeKey) {
  const block = cmake.match(new RegExp(`set\\(OFSL_MODULE_PAL_${cmakeKey}_SOURCES([\\s\\S]*?)\\)`, 'u'))?.[1];
  assert.ok(block, `${cmakeKey} 缺少 PAL source block`);
  return block;
}

function extractCmakeSources(block) {
  return [...block.matchAll(/([A-Za-z0-9_]+\/[A-Za-z0-9_]+\.cpp)/gu)].map((match) => match[1]);
}

test('P025 CapabilityProvider 公共头必须独立于既有 Runtime/System/RAM provider', () => {
  const headerPath = resolve(palRoot, 'capability_provider.hpp');
  assert.equal(existsSync(headerPath), true, '缺少 CapabilityProvider 公共头文件');
  const header = read('cpp/pal/platform/capability_provider.hpp');
  assert.match(header, /class CapabilityProvider\b/u);
  assert.match(header, /enum class CapabilityId\s*:\s*std::uint8_t/u);
  for (const id of ['P001', 'P002', 'P005', 'P006', 'P025']) {
    assert.match(header, new RegExp(`${id}\\s*=`, 'u'));
  }
  assert.match(header, /struct CapabilitySupport/u);
  assert.match(header, /enum class CapabilitySource\s*:\s*std::int32_t/u);
  for (const [source, value] of [['WINDOWS', 1], ['LINUX', 2], ['MACOS', 3], ['IOS', 4], ['ANDROID', 5], ['WEB', 6], ['UNKNOWN', 7]]) {
    assert.match(header, new RegExp(`${source}\\s*=\\s*${value}`, 'u'));
  }
  assert.match(header, /class CapabilityProvider/u);
  assert.match(header, /support\(CapabilityId id\)/u);
  assert.match(header, /CapabilityProvider& defaultCapabilityProvider\(\) noexcept;/u);
  assert.doesNotMatch(header, /RuntimeInfoProvider|SystemInfoProvider|RAMInfoProvider/u);
});

test('P025 六宿主拥有独立静态 provider，source 与宿主准确对应', () => {
  for (const host of hosts) {
    const headerPath = `cpp/pal/platform/${host.name}/capability_list_${host.name}.hpp`;
    const sourcePath = `cpp/pal/platform/${host.name}/capability_list_${host.name}.cpp`;
    assert.equal(existsSync(resolve(root, headerPath)), true, `缺少 ${host.name} Capability 头文件`);
    assert.equal(existsSync(resolve(root, sourcePath)), true, `缺少 ${host.name} Capability 实现`);
    const header = read(headerPath);
    const implementation = read(sourcePath);
    assert.match(header, new RegExp(`class ${host.className}CapabilityProvider\\b`, 'u'));
    assert.match(implementation, new RegExp(`${host.className}CapabilityProvider::source`, 'u'));
    assert.match(implementation, new RegExp(`${host.className}CapabilityProvider::support`, 'u'));
    assert.match(implementation, new RegExp(`CapabilitySource::${host.source}`, 'u'));
    assert.match(`${header}\n${implementation}`, /#include\s+["<]\.\.\/capability_provider\.hpp[">]/u);
    assert.doesNotMatch(`${header}\n${implementation}`, /RuntimeInfoProvider|SystemInfoProvider|RAMInfoProvider/u);
  }
});

test('P025 provider 只返回固定 25 项静态能力，不引入宿主系统库或探测 API', () => {
  for (const host of hosts) {
    const implementation = read(`cpp/pal/platform/${host.name}/capability_list_${host.name}.cpp`);
    assert.match(implementation, /CapabilitySupport/u);
    for (const id of ['P001', 'P002', 'P005', 'P006', 'P025']) {
      if (host.name === 'wasm' && id === 'P005') continue;
      assert.match(implementation, new RegExp(`CapabilityId::${id}`, 'u'));
    }
    assert.doesNotMatch(implementation, /<windows\.h>|<sys\/|TargetConditionals|__system_property_get|sysctlbyname|GetEnvironmentVariable|uname\s*\(/u);
    assert.doesNotMatch(implementation, /getenv\s*\(|getifaddrs|CreateToolhelp32Snapshot|GetAdaptersInfo|udev|IOKit|CoreBluetooth/u);
  }
});

test('P025 静态状态按宿主真实实现报告，未实现能力保持 false/null', () => {
  for (const host of hosts) {
    const implementation = read(`cpp/pal/platform/${host.name}/capability_list_${host.name}.cpp`);
    assert.match(implementation, /CapabilityId::P001\s*:\s*return availableSupport\(\)/u);
    assert.match(implementation, /CapabilityId::P002\s*:\s*return availableSupport\(\)/u);
    assert.match(implementation, /CapabilityId::P006\s*:\s*return availableSupport\(\)/u);
    assert.match(implementation, /CapabilityId::P025\s*:\s*return availableSupport\(\)/u);
    if (host.name !== 'wasm') {
      assert.match(implementation, /CapabilityId::P005\s*:\s*return availableSupport\(\)/u);
    } else {
      assert.doesNotMatch(implementation, /CapabilityId::P005\s*:\s*return availableSupport\(\)/u);
    }
    assert.match(implementation, /CapabilitySupport support\{true,\s*false,/u);
    assert.match(implementation, /CapabilitySupport support\{\}/u);
    assert.match(implementation, /default\s*:\s*return unavailableSupport\(\)/u);
  }
});

test('P005 available 声明与 CPU provider 返回码闭合，WASM 保持 false/-5', () => {
  for (const host of nativeHosts) {
    const capability = read(`cpp/pal/platform/${host.name}/capability_list_${host.name}.cpp`);
    const cpu = read(`cpp/pal/hardware/${host.name}/cpu_list_${host.name}.cpp`);
    assert.match(capability, /CapabilityId::P005\s*:\s*return availableSupport\(\)/u);
    assert.doesNotMatch(cpu, /return\s+OFSN_ERR_NOT_SUPPORTED\s*;/u, `${host.name} P005 已声明 available，不得固定返回 -5`);
  }

  const wasmCapability = read('cpp/pal/platform/wasm/capability_list_wasm.cpp');
  const wasmCPU = read('cpp/pal/hardware/wasm/cpu_list_wasm.cpp');
  assert.doesNotMatch(wasmCapability, /CapabilityId::P005\s*:\s*return availableSupport\(\)/u);
  assert.match(wasmCPU, /return\s+OFSN_ERR_NOT_SUPPORTED\s*;/u);
});

test('P025 CMake 每个宿主只追加本宿主 capability_list 源，WASM 不链接系统库', () => {
  const cmake = read('cpp/pal/platform/CMakeLists.txt');
  const selectedSources = [];
  for (const host of hosts) {
    const actualSources = extractCmakeSources(readCmakeSourceBlock(cmake, host.cmakeKey));
    const expected = `${host.name}/capability_list_${host.name}.cpp`;
    assert.equal(actualSources.filter((source) => source === expected).length, 1, `${host.name} capability 源必须恰好一次`);
    assert.ok(actualSources.every((source) => source.startsWith(`${host.name}/`)), `${host.name} 源文件不得跨宿主引用`);
    selectedSources.push(...actualSources);
  }
  assert.equal(new Set(selectedSources).size, selectedSources.length, 'PAL 源文件不得重复归属');
  assert.match(cmake, /set\(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES\s*\)/u);
});

test('P025 各宿主恰好定义一次 defaultCapabilityProvider 分派', () => {
  const header = read('cpp/pal/platform/capability_provider.hpp');
  assert.match(header, /CapabilityProvider& defaultCapabilityProvider\(\) noexcept;/u);
  for (const host of hosts) {
    const implementation = read(`cpp/pal/platform/${host.name}/capability_list_${host.name}.cpp`);
    assert.equal(
      (implementation.match(/CapabilityProvider& defaultCapabilityProvider\(\) noexcept/g) ?? []).length,
      1,
      `${host.name} 必须恰好定义一次 defaultCapabilityProvider`,
    );
    assert.match(
      implementation,
      new RegExp(`static ${host.name === 'macos' ? 'macos' : host.name}::${host.className}CapabilityProvider provider`),
    );
  }
});
