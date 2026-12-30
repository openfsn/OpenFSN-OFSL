import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');

function read(relativePath) {
  return readFileSync(resolve(root, relativePath), 'utf8');
}

test('platform C++ 示例按宿主映射 System.info source', () => {
  const source = read('examples/platform-v2/cpp/main.cpp');
  assert.match(source, /#if defined\(__EMSCRIPTEN__\)[\s\S]*?Source::WEB/u);
  assert.match(source, /#elif defined\(__ANDROID__\)[\s\S]*?Source::ANDROID/u);
  assert.match(source, /#elif defined\(__APPLE__\) && TARGET_OS_IPHONE[\s\S]*?Source::IOS/u);
  assert.match(source, /#elif defined\(__APPLE__\)[\s\S]*?Source::MACOS/u);
  assert.match(source, /#elif defined\(__linux__\)[\s\S]*?Source::LINUX/u);
});

test('platform 示例 C++/typed SDK 消费者对齐硬件拆分边界，保留 Capability.list RAM 分类校验', () => {
  const cppSource = read('examples/platform-v2/cpp/main.cpp');
  const tsSource = read('examples/platform-v2/typescript/src/case.ts');
  const typedSource = read('tests/platform/native/typed_sdk_smoke.cpp');

  for (const source of [cppSource, typedSource]) {
    assert.doesNotMatch(source, /\bRAM::info\b|\bCPU::list\b/u);
    assert.match(source, /DeviceCategory::RAM/u);
    assert.match(source, /platform\.RAM\.info/u);
  }
  assert.doesNotMatch(tsSource, /\b(?:RAM\.info|CPU\.list)\s*\(/u);
  assert.match(tsSource, /DeviceCategory\.RAM/u);
});

test('platform 示例 README 同时说明 P001/P002/P025 公开方法与 hardware 拆分归属', () => {
  const readme = read('examples/platform-v2/README.md');
  assert.match(readme, /P001[\s\S]*P002/u);
  assert.match(readme, /P025/u);
  assert.match(readme, /System\.info/u);
  assert.match(readme, /Runtime\.info/u);
  assert.match(readme, /Capability\.list/u);
  assert.match(readme, /@openfsn\/ofsl-hardware/u);
});

test('platform C++ typed SDK smoke 覆盖 P001 System.info 六字段与权限', () => {
  const source = read('tests/platform/native/typed_sdk_smoke.cpp');
  assert.match(source, /platform\.system\.read/u);
  assert.match(source, /System::info/u);
  for (const field of ['family', 'name', 'version', 'buildNumber', 'kernelName', 'kernelVersion']) {
    assert.match(source, new RegExp(`systemResult\\.data\\.${field}`));
  }
  assert.match(source, /systemResult\.meta\.ageMs\s*!=\s*0/u);
  assert.match(source, /systemResult\.meta\.issues/u);
});

test('platform P001/P002/P025 C++/typed SDK/TS-WASM 消费者保持宿主 source 与授权边界', () => {
  const cppSource = read('examples/platform-v2/cpp/main.cpp');
  const tsSource = read('examples/platform-v2/typescript/src/case.ts');
  const cppReadme = read('examples/platform-v2/cpp/README.md');
  const tsReadme = read('examples/platform-v2/typescript/README.md');

  assert.match(cppSource, /expectedSource\(\)/u);
  assert.match(cppSource, /PLATFORM-P001-P002-P025-CPP/u);
  assert.match(tsSource, /import \{[\s\S]*Capability[\s\S]*\} from '@openfsn\/ofsl-platform'/u);
  assert.match(tsSource, /PLATFORM-P001-P002-P025-TS-WASM/u);
  for (const readme of [cppReadme, tsReadme]) {
    assert.match(readme, /@openfsn\/ofsl-hardware/u);
  }
});

test('platform P025 C++/typed SDK 消费者覆盖静态 25 项、权限、筛选与截断', () => {
  const cppSource = read('examples/platform-v2/cpp/main.cpp');
  const typedSource = read('tests/platform/native/typed_sdk_smoke.cpp');
  for (const source of [cppSource, typedSource]) {
    assert.match(source, /Capability::list/u);
    assert.match(source, /platform\.capability\.read/u);
    assert.match(source, /25/u);
    assert.match(source, /DeviceCategory::RAM/u);
    assert.match(source, /truncated/u);
    assert.match(source, /ageMs\s*!=\s*0/u);
  }
  for (const id of [
    'platform.System.info',
    'platform.Runtime.info',
    'platform.CPU.list',
    'platform.RAM.info',
    'platform.Capability.list',
  ]) {
    assert.match(typedSource, new RegExp(id.replaceAll('.', '\\.'), 'u'));
  }
});

test('platform TS-WASM 示例消费 P025 并保持 bigint/null 与公开输出边界', () => {
  const source = read('examples/platform-v2/typescript/src/case.ts');
  assert.match(source, /Capability\.list/u);
  assert.match(source, /platform\.capability\.read/u);
  assert.match(source, /DeviceCategory\.RAM/u);
  assert.match(source, /maxItems\s*:\s*1/u);
  assert.match(source, /totalCount/u);
  assert.match(source, /truncated/u);
  assert.match(source, /ageMs\s*===\s*0/u);
  assert.match(source, /bigint/u);
  assert.match(source, /Capability\.list\(denied/u);
});

test('platform P025 敏感词检查允许固定 name 但覆盖可变文本字段', () => {
  const source = read('examples/platform-v2/typescript/src/case.ts');
  const start = source.indexOf('function ensureCapabilityListShape');
  const end = source.indexOf('\n}\n\nexport async function runCase', start);
  assert.ok(start >= 0 && end > start, '缺少 Capability.list shape helper');
  const helper = source.slice(start, end);
  assert.match(helper, /platform\.Process\.readWorkingDirectory/u);
  assert.match(helper, /item\.reason/u);
  assert.match(helper, /item\.version/u);
  assert.match(helper, /item\.notes/u);
  assert.match(helper, /capabilityVariableText/u);
  assert.match(helper, /JSON\.stringify\(capabilityVariableText/u);
  assert.doesNotMatch(helper, /JSON\.stringify\(result/u);
});

test('platform C++ --ci-json 输出只闭合根对象一次', () => {
  const source = read('examples/platform-v2/cpp/main.cpp');
  const suffixes = [...source.matchAll(/<< capabilities\.meta\.issues\.size\(\) << "(\}+?)\\n";/gu)];
  assert.equal(suffixes.length, 1, '必须存在唯一的 ci-json 末尾输出');
  assert.equal(suffixes[0][1], '}}}', 'ci-json 必须闭合 capability、authorized 与根对象');
});

test('platform C++ 示例使用 RAII 管理授权 context 的异常路径', () => {
  const source = read('examples/platform-v2/cpp/main.cpp');
  assert.match(source, /class ContextOwner/u);
  assert.match(source, /~ContextOwner\(\)\s*\{\s*ofsn_context_destroy\(context_\);\s*\}/su);
  assert.doesNotMatch(source, /ofsn_context_destroy\(deniedContext\)/u);
  assert.doesNotMatch(source, /ofsn_context_destroy\(allowedContext\)/u);
});

test('platform P006 矩阵声明 RAM suite 并包含权限、参数、WASM 与 Windows 向量', () => {
  const manifest = JSON.parse(read('tests/modules/platform/matrix.manifest.json'));
  assert.ok(manifest.suites.includes('platform-ram'));
  const vectors = JSON.parse(read('tests/modules/platform/vectors/platform-ram.json'));
  assert.ok(Array.isArray(vectors));
  for (const id of [
    'ram-info-missing-auth',
    'ram-info-wrong-scope',
    'ram-info-invalid-max-age',
    'ram-info-wasm-success',
    'ram-info-cpp-windows-success',
  ]) {
    assert.ok(vectors.some((vector) => vector.id === id), `缺少 P006 向量：${id}`);
  }
  const wasm = vectors.find((vector) => vector.id === 'ram-info-wasm-success');
  const cpp = vectors.find((vector) => vector.id === 'ram-info-cpp-windows-success');
  assert.deepEqual(wasm.context.permissions, ['platform.ram.read']);
  assert.deepEqual(cpp.context.permissions, ['platform.ram.read']);
  assert.equal(wasm.expect.json.data.installedBytes, null);
  assert.equal(cpp.expect.json.meta.source, 1);
  assert.equal(cpp.expect.json.meta.coverage, 1);
});
