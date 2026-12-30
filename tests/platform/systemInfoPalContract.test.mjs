import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const palRoot = resolve(root, 'cpp/pal/platform');
const cmakePath = resolve(palRoot, 'CMakeLists.txt');

const providerSources = Object.freeze({
  runtime: 'runtime_info',
  system: 'system_info',
  capability: 'capability_list',
  environment: 'environment',
  appDirectory: 'app_directory',
  process: 'process_info',
});
const hosts = Object.freeze([
  { name: 'windows', source: 'WINDOWS', className: 'Windows', cmakeKey: 'NATIVE_WINDOWS', requiredProviders: ['runtime', 'system', 'capability', 'environment', 'appDirectory', 'process'] },
  { name: 'linux', source: 'LINUX', className: 'Linux', cmakeKey: 'NATIVE_LINUX', requiredProviders: ['runtime', 'system', 'capability', 'environment', 'appDirectory', 'process'] },
  { name: 'macos', source: 'MACOS', className: 'MacOS', cmakeKey: 'NATIVE_MACOS', requiredProviders: ['runtime', 'system', 'capability', 'environment', 'appDirectory', 'process'] },
  { name: 'android', source: 'ANDROID', className: 'Android', cmakeKey: 'NATIVE_ANDROID', requiredProviders: ['runtime', 'system', 'capability', 'environment', 'appDirectory', 'process'] },
  { name: 'ios', source: 'IOS', className: 'IOS', cmakeKey: 'NATIVE_IOS', requiredProviders: ['runtime', 'system', 'capability', 'environment', 'appDirectory', 'process'] },
  { name: 'wasm', source: 'WEB', className: 'Wasm', cmakeKey: 'WASM', requiredProviders: ['runtime', 'system', 'capability', 'environment', 'appDirectory', 'process'] },
]);

function read(relativePath) {
  return readFileSync(resolve(root, relativePath), 'utf8');
}

test('P001 SystemInfoProvider 保持独立六字段契约与数值 source', () => {
  const headerPath = resolve(palRoot, 'system_info_provider.hpp');
  assert.equal(existsSync(headerPath), true, '缺少 SystemInfoProvider 头文件');
  const header = read('cpp/pal/platform/system_info_provider.hpp');
  assert.match(header, /enum class SystemInfoSource\s*:\s*std::int32_t/u);
  assert.match(header, /WINDOWS\s*=\s*1/u);
  assert.match(header, /LINUX\s*=\s*2/u);
  assert.match(header, /MACOS\s*=\s*3/u);
  assert.match(header, /IOS\s*=\s*4/u);
  assert.match(header, /ANDROID\s*=\s*5/u);
  assert.match(header, /WEB\s*=\s*6/u);
  assert.match(header, /UNKNOWN\s*=\s*7/u);
  for (const field of ['family', 'name', 'version', 'buildNumber', 'kernelName', 'kernelVersion']) {
    assert.match(header, new RegExp(`std::optional<std::string> ${field}`));
  }
  assert.match(header, /class SystemInfoProvider/);
  assert.doesNotMatch(header, /RuntimeInfoProvider|runtime_info_provider/u);
});

test('P001 每个宿主拥有独立 provider，且不通过 RuntimeInfoProvider 继承', () => {
  for (const host of hosts) {
    const headerPath = `cpp/pal/platform/${host.name}/system_info_${host.name}.hpp`;
    const sourcePath = `cpp/pal/platform/${host.name}/system_info_${host.name}.cpp`;
    assert.equal(existsSync(resolve(root, headerPath)), true, `缺少 ${host.name} SystemInfo 头文件`);
    assert.equal(existsSync(resolve(root, sourcePath)), true, `缺少 ${host.name} SystemInfo 实现`);
    const header = read(headerPath);
    const implementation = read(sourcePath);
    assert.match(header, new RegExp(`class ${host.className}SystemInfoProvider`));
    assert.match(implementation, new RegExp(`${host.className}SystemInfoProvider::collect`));
    assert.match(implementation, new RegExp(`SystemInfoSource::${host.source}`));
    assert.doesNotMatch(`${header}\n${implementation}`, /RuntimeInfoProvider|runtime_info_provider/u);
  }
});

test('P001 每个宿主 PAL 头文件的 include guard 必须完全一致', () => {
  for (const host of hosts) {
    const header = read(`cpp/pal/platform/${host.name}/system_info_${host.name}.hpp`);
    const ifndef = header.match(/^#ifndef\s+(\S+)/u)?.[1];
    const define = header.match(/^#define\s+(\S+)/mu)?.[1];
    const endif = header.match(/^#endif\s+\/\/\s+(\S+)/mu)?.[1];
    assert.ok(ifndef, `${host.name} 缺少 include guard #ifndef`);
    assert.equal(define, ifndef, `${host.name} 的 #define 必须与 #ifndef 一致`);
    assert.equal(endif, ifndef, `${host.name} 的 #endif 注释必须与 #ifndef 一致`);
  }
});

test('P001 CMake 每宿主按 required provider 集合选择隔离源文件，并保持 WASM 无系统库', () => {
  assert.equal(existsSync(cmakePath), true, '缺少 platform PAL CMakeLists.txt');
  const cmake = read('cpp/pal/platform/CMakeLists.txt');
  const selectedSources = [];
  for (const host of hosts) {
    const block = readCmakeSourceBlock(cmake, host.cmakeKey);
    const actualSources = extractCmakeSources(block);
    const expectedSources = host.requiredProviders.map((provider) => (
      `${host.name}/${providerSources[provider]}_${host.name}.cpp`
    ));
    assert.deepEqual(actualSources, expectedSources, `${host.name} provider 源集合必须与声明一致`);
    assert.ok(actualSources.every((source) => source.startsWith(`${host.name}/`)), `${host.name} 源文件不得跨宿主引用`);
    selectedSources.push(...actualSources);
  }
  assert.equal(new Set(selectedSources).size, selectedSources.length, '每个宿主的 PAL 源文件不得重复归属');
  assert.match(cmake, /set\(OFSL_MODULE_PAL_WASM_SYSTEM_LIBRARIES\s*\)/u);
});

test('P001 宿主实现使用事实来源，禁止把未知字段伪装为默认值', () => {
  const windows = read('cpp/pal/platform/windows/system_info_windows.cpp');
  const linux = read('cpp/pal/platform/linux/system_info_linux.cpp');
  const apple = `${read('cpp/pal/platform/macos/system_info_macos.cpp')}\n${read('cpp/pal/platform/ios/system_info_ios.cpp')}`;
  const android = read('cpp/pal/platform/android/system_info_android.cpp');
  const wasm = read('cpp/pal/platform/wasm/system_info_wasm.cpp');
  assert.match(windows, /RtlGetVersion|ntdll/u);
  assert.doesNotMatch(windows, /GetVersionEx|VerifyVersionInfo/u);
  assert.match(linux, /uname/u);
  assert.match(linux, /os-release/u);
  assert.match(apple, /sysctlbyname/u);
  assert.match(android, /__system_property_get/u);
  assert.doesNotMatch(wasm, /<windows\.h>|sysctl|system_properties|unistd\.h/u);
});

test('P001 每个宿主恰好定义一次 defaultSystemInfoProvider 分派', () => {
  const header = read('cpp/pal/platform/system_info_provider.hpp');
  assert.match(header, /SystemInfoProvider& defaultSystemInfoProvider\(\) noexcept;/u);
  for (const host of hosts) {
    const implementation = read(`cpp/pal/platform/${host.name}/system_info_${host.name}.cpp`);
    assert.equal(
      (implementation.match(/SystemInfoProvider& defaultSystemInfoProvider\(\) noexcept/g) ?? []).length,
      1,
      `${host.name} 必须恰好定义一次 defaultSystemInfoProvider`,
    );
    assert.match(
      implementation,
      new RegExp(`static ${host.name === 'macos' ? 'macos' : host.name}::${host.className}SystemInfoProvider provider`),
    );
  }
});

function readCmakeSourceBlock(cmake, cmakeKey) {
  const block = cmake.match(new RegExp(`set\\(OFSL_MODULE_PAL_${cmakeKey}_SOURCES([\\s\\S]*?)\\)`, 'u'))?.[1];
  assert.ok(block, `${cmakeKey} 缺少 PAL source block`);
  return block;
}

function extractCmakeSources(block) {
  return [...block.matchAll(/([A-Za-z0-9_]+\/[A-Za-z0-9_]+\.cpp)/gu)].map((match) => match[1]);
}
