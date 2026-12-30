import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const palRoot = resolve(root, 'cpp/pal/hardware');
const hosts = Object.freeze([
  { name: 'windows', source: 'WINDOWS', className: 'Windows', cmakeKey: 'NATIVE_WINDOWS' },
  { name: 'linux', source: 'LINUX', className: 'Linux', cmakeKey: 'NATIVE_LINUX' },
  { name: 'macos', source: 'MACOS', className: 'MacOS', cmakeKey: 'NATIVE_MACOS' },
  { name: 'android', source: 'ANDROID', className: 'Android', cmakeKey: 'NATIVE_ANDROID' },
  { name: 'ios', source: 'IOS', className: 'IOS', cmakeKey: 'NATIVE_IOS' },
  { name: 'wasm', source: 'WEB', className: 'Wasm', cmakeKey: 'WASM' },
]);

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

test('P005 CPUListProvider 独立表达聚合拓扑，不借用其他 provider', () => {
  const headerPath = resolve(palRoot, 'cpu_list_provider.hpp');
  assert.equal(existsSync(headerPath), true, '缺少 CPUListProvider 公共头文件');
  const header = read('cpp/pal/hardware/cpu_list_provider.hpp');
  assert.match(header, /enum class CPUListSource\s*:\s*std::int32_t/u);
  assert.match(header, /struct CPUCacheObservation/u);
  assert.match(header, /struct CPUInfoObservation/u);
  assert.match(header, /struct CPUListObservation/u);
  for (const field of ['manufacturer', 'model', 'architecture']) {
    assert.match(header, new RegExp(`std::optional<std::string> ${field}`, 'u'));
  }
  for (const field of ['physicalCores', 'logicalProcessors']) {
    assert.match(header, new RegExp(`std::optional<std::uint32_t> ${field}`, 'u'));
  }
  for (const field of ['baseFrequencyHz', 'maxFrequencyHz']) {
    assert.match(header, new RegExp(`std::optional<std::uint64_t> ${field}`, 'u'));
  }
  assert.match(header, /std::optional<std::vector<CPUCacheObservation>> caches/u);
  assert.match(header, /std::optional<std::vector<std::string>> instructionSets/u);
  assert.match(header, /bool topologyAggregated\s*=\s*false/u);
  assert.match(header, /class CPUListProvider/u);
  assert.match(header, /CPUListProvider& defaultCPUListProvider\(\) noexcept;/u);
  assert.doesNotMatch(header, /RAMInfoProvider|SystemInfoProvider|CapabilityProvider/u);
});

test('P005 六宿主各自拥有独立 CPU provider 与唯一 source', () => {
  for (const host of hosts) {
    const headerPath = `cpp/pal/hardware/${host.name}/cpu_list_${host.name}.hpp`;
    const sourcePath = `cpp/pal/hardware/${host.name}/cpu_list_${host.name}.cpp`;
    assert.equal(existsSync(resolve(root, headerPath)), true, `缺少 ${host.name} CPU 头文件`);
    assert.equal(existsSync(resolve(root, sourcePath)), true, `缺少 ${host.name} CPU 实现`);
    const header = read(headerPath);
    const implementation = read(sourcePath);
    assert.match(header, new RegExp(`class ${host.className}CPUListProvider\\b`, 'u'));
    assert.match(implementation, new RegExp(`${host.className}CPUListProvider::collect`, 'u'));
    assert.match(implementation, new RegExp(`CPUListSource::${host.source}`, 'u'));
    assert.equal((implementation.match(/CPUListProvider& defaultCPUListProvider\(\) noexcept/g) ?? []).length, 1);
    assert.doesNotMatch(`${header}\n${implementation}`, /RAMInfoProvider|SystemInfoProvider|CapabilityProvider/u);
  }
});

test('P005 Windows 只提交真实聚合事实，不使用 WMI shell 或 benchmark 猜测', () => {
  const windows = read('cpp/pal/hardware/windows/cpu_list_windows.cpp');
  assert.match(windows, /GetLogicalProcessorInformationEx\s*\(\s*RelationProcessorCore/u);
  assert.match(windows, /GetLogicalProcessorInformationEx\s*\(\s*RelationProcessorPackage/u);
  assert.match(windows, /GetActiveProcessorCount\s*\(\s*ALL_PROCESSOR_GROUPS/u);
  assert.match(windows, /GetNativeSystemInfo/u);
  assert.match(windows, /cpu_architecture\.hpp/u);
  assert.match(windows, /normalizeCPUArchitecture/u);
  assert.match(windows, /VendorIdentifier/u);
  assert.match(windows, /ProcessorNameString/u);
  assert.match(windows, /summarizePackages/u);
  assert.match(windows, /topologyAggregated\s*=\s*false/u);
  assert.doesNotMatch(windows, /\bwmic\b|Win32_Processor|PowerShell|popen|system\s*\(|benchmark|QueryPerformanceCounter/u);
  assert.doesNotMatch(windows, /PROCESSOR_ARCHITECTURE_(?:AMD64|ARM|ARM64|INTEL):\s*return\s*"(?:X86|X64|ARM|ARM64)"/u);
  assert.doesNotMatch(windows, /baseFrequencyHz\s*=|maxFrequencyHz\s*=|caches\s*=|instructionSets\s*=/u);
});

test('P005 Linux/Android 通过公共 Linux-family helper 读取有界 procfs/sysfs 事实', () => {
  const helperPath = resolve(palRoot, 'linux_family/cpu_list_linux_family.hpp');
  assert.equal(existsSync(helperPath), true, '缺少 Linux/Android CPU 公共 helper');
  const helper = read('cpp/pal/hardware/linux_family/cpu_list_linux_family.hpp');
  assert.match(helper, /\/proc\/cpuinfo/u);
  assert.match(helper, /\/sys\/devices\/system\/cpu/u);
  assert.match(helper, /physical id/u);
  assert.match(helper, /core id/u);
  assert.match(helper, /cpuinfo_max_freq/u);
  assert.match(helper, /topologyAggregated/u);
  assert.match(helper, /kMaxCpuInfoBytes/u);
  assert.match(helper, /normalizeCPUArchitecture/u);
  assert.doesNotMatch(helper, /return std::string\(std::begin\(snapshot\.machine\)/u);
  assert.doesNotMatch(helper, /popen|system\s*\(|benchmark|std::thread::hardware_concurrency/u);

  for (const host of ['linux', 'android']) {
    const implementation = read(`cpp/pal/hardware/${host}/cpu_list_${host}.cpp`);
    assert.match(implementation, /linux_family::collectCPUList/u);
    assert.doesNotMatch(implementation, /return OFSN_ERR_NOT_SUPPORTED;/u);
  }
});

test('P005 macOS/iOS 通过公共 Apple PAL helper 读取有界 sysctl 事实', () => {
  const helperPath = resolve(palRoot, 'apple/cpu_list_apple.hpp');
  assert.equal(existsSync(helperPath), true, '缺少 Apple CPU 公共 helper');
  const helper = read('cpp/pal/hardware/apple/cpu_list_apple.hpp');
  for (const name of ['hw.machine', 'hw.physicalcpu', 'hw.logicalcpu', 'hw.cachelinesize']) {
    assert.match(helper, new RegExp(name.replace('.', '\\.'), 'u'));
  }
  assert.match(helper, /sysctlbyname/u);
  assert.match(helper, /topologyAggregated\s*=\s*true/u);
  assert.match(helper, /kMaxSysctlStringBytes/u);
  assert.match(helper, /normalizeCPUArchitecture/u);
  assert.doesNotMatch(helper, /cpu\.architecture\s*=\s*detail::readSysctlString/u);
  assert.doesNotMatch(helper, /popen|system\s*\(|benchmark/u);

  for (const host of ['macos', 'ios']) {
    const implementation = read(`cpp/pal/hardware/${host}/cpu_list_${host}.cpp`);
    assert.match(implementation, /apple::collectCPUList/u);
    assert.doesNotMatch(implementation, /return OFSN_ERR_NOT_SUPPORTED;/u);
  }
});

test('P005 宿主架构统一映射到冻结 CPUArchitecture 闭集', () => {
  const headerPath = resolve(palRoot, 'cpu_architecture.hpp');
  assert.equal(existsSync(headerPath), true, '缺少 CPUArchitecture PAL 唯一映射入口');
  const header = read('cpp/pal/hardware/cpu_architecture.hpp');
  for (const value of ['X86', 'X64', 'ARM', 'ARM64', 'RISCV64', 'LOONGARCH64', 'UNKNOWN']) {
    assert.match(header, new RegExp(`"${value}"`, 'u'));
  }
  assert.doesNotMatch(header, /locale|setlocale|std::tolower/u);
});

test('P005 WASM 在无宿主桥时明确返回不支持', () => {
  const implementation = read('cpp/pal/hardware/wasm/cpu_list_wasm.cpp');
  assert.match(implementation, /return OFSN_ERR_NOT_SUPPORTED;/u);
  assert.doesNotMatch(implementation, /items\.(?:push_back|emplace_back)|physicalCores\s*=|logicalProcessors\s*=/u);
});

test('P005 CMake 按宿主隔离源与 Windows 注册表链接依赖', () => {
  const cmake = read('cpp/pal/hardware/CMakeLists.txt');
  const selectedSources = [];
  for (const host of hosts) {
    const actualSources = extractCmakeSources(readCmakeSourceBlock(cmake, host.cmakeKey));
    const expected = `${host.name}/cpu_list_${host.name}.cpp`;
    assert.equal(actualSources.filter((source) => source === expected).length, 1, `${host.name} CPU 源必须恰好一次`);
    assert.ok(actualSources.every((source) => source.startsWith(`${host.name}/`)), `${host.name} 源文件不得跨宿主引用`);
    selectedSources.push(...actualSources);
  }
  assert.equal(new Set(selectedSources).size, selectedSources.length, 'PAL 源文件不得重复归属');
  const windowsLibraries = cmake.match(/set\(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES([\s\S]*?)\)/u)?.[1] ?? '';
  assert.match(windowsLibraries, /advapi32/u);
  assert.match(cmake, /set\(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES\s*\)/u);
});
