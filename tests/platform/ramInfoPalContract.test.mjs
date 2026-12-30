import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const palRoot = resolve(root, 'cpp/pal/hardware');
const hosts = [
  ['windows', 'WINDOWS', 'Windows'],
  ['linux', 'LINUX', 'Linux'],
  ['macos', 'MACOS', 'MacOS'],
  ['android', 'ANDROID', 'Android'],
  ['ios', 'IOS', 'IOS'],
  ['wasm', 'WEB', 'Wasm'],
];

function read(relativePath) {
  return readFileSync(resolve(root, relativePath), 'utf8');
}

test('P006 RAMInfoProvider 保持五字段 uint64 nullable 独立契约', () => {
  const headerPath = resolve(palRoot, 'ram_info_provider.hpp');
  assert.equal(existsSync(headerPath), true, '缺少 RAMInfoProvider 头文件');
  const header = read('cpp/pal/hardware/ram_info_provider.hpp');
  assert.match(header, /enum class RAMInfoSource\s*:\s*std::int32_t/u);
  for (const value of ['WINDOWS = 1', 'LINUX = 2', 'MACOS = 3', 'IOS = 4', 'ANDROID = 5', 'WEB = 6', 'UNKNOWN = 7']) {
    assert.match(header, new RegExp(value.replace(' ', '\\s*'), 'u'));
  }
  for (const field of ['installedBytes', 'usableBytes', 'availableBytes', 'swapTotalBytes', 'swapFreeBytes']) {
    assert.match(header, new RegExp(`std::optional<std::uint64_t> ${field}`, 'u'));
  }
  assert.match(header, /class RAMInfoProvider/u);
  assert.doesNotMatch(header, /SystemInfoProvider|RuntimeInfoProvider/u);
});

test('P006 每个宿主拥有独立 RAM provider，且 source 分派唯一', () => {
  for (const [host, source, className] of hosts) {
    const headerPath = `cpp/pal/hardware/${host}/ram_info_${host}.hpp`;
    const sourcePath = `cpp/pal/hardware/${host}/ram_info_${host}.cpp`;
    assert.equal(existsSync(resolve(root, headerPath)), true, `缺少 ${host} RAM 头文件`);
    assert.equal(existsSync(resolve(root, sourcePath)), true, `缺少 ${host} RAM 实现`);
    const header = read(headerPath);
    const implementation = read(sourcePath);
    assert.match(header, new RegExp(`class ${className}RAMInfoProvider`, 'u'));
    assert.match(implementation, new RegExp(`${className}RAMInfoProvider::collect`, 'u'));
    assert.match(implementation, new RegExp(`RAMInfoSource::${source}`, 'u'));
    assert.equal((implementation.match(/RAMInfoProvider& defaultRAMInfoProvider\(\) noexcept/g) ?? []).length, 1);
  }
});

test('P006 宿主来源与单位边界不可伪造', () => {
  const windows = read('cpp/pal/hardware/windows/ram_info_windows.cpp');
  const linux = read('cpp/pal/hardware/linux/ram_info_linux.cpp');
  const android = read('cpp/pal/hardware/android/ram_info_android.cpp');
  const wasm = read('cpp/pal/hardware/wasm/ram_info_wasm.cpp');
  assert.match(windows, /GlobalMemoryStatusEx/u);
  assert.match(windows, /GetPhysicallyInstalledSystemMemory/u);
  assert.match(windows, /EnumPageFilesW/u);
  assert.match(windows, /GetSystemInfo/u);
  assert.doesNotMatch(windows, /ullTotalPageFile|ullAvailPageFile/u);
  assert.match(linux, /sysinfo/u);
  assert.match(linux, /meminfo|MemTotal/u);
  assert.match(android, /ActivityManager|totalMem|availMem/u);
  assert.doesNotMatch(android, /installedBytes\s*=\s*.*totalMem/u);
  assert.match(android, /result\.data\.availableBytes\s*=\s*std::nullopt/u);
  assert.doesNotMatch(android, /freeram|availMem/u);
  assert.match(wasm, /RAMInfo(?:Observation)?\{\}/u);
  assert.doesNotMatch(wasm, /<windows\.h>|sysctl|ActivityManager/u);
});

test('P006 CMake 六宿主增量源集且 WASM 无系统库', () => {
  const cmake = read('cpp/pal/hardware/CMakeLists.txt');
  for (const [host] of hosts.slice(0, 5)) {
    const block = cmake.match(new RegExp(`set\\(OFSL_MODULE_PAL_NATIVE_${host.toUpperCase()}_SOURCES([\\s\\S]*?)\\)`, 'u'))?.[1] ?? '';
    assert.match(block, new RegExp(`${host}/ram_info_${host}\\.cpp`, 'u'));
  }
  const wasmBlock = cmake.match(/set\(OFSL_MODULE_PAL_WASM_SOURCES([\s\S]*?)\)/u)?.[1] ?? '';
  assert.match(wasmBlock, /wasm\/ram_info_wasm\.cpp/u);
  assert.match(cmake, /set\(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES\s*\)/u);
  const windowsLibraries = cmake.match(/set\(OFSL_MODULE_PAL_NATIVE_WINDOWS_SYSTEM_LIBRARIES([\s\S]*?)\)/u)?.[1] ?? '';
  assert.match(windowsLibraries, /psapi/u);
});
