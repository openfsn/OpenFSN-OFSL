import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ofstdReleaseUnits } from '../../../scripts/release/module-profiles.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const rootCmake = readFileSync(resolve(repoRoot, 'CMakeLists.txt'), 'utf8');
const moduleCmake = readFileSync(resolve(repoRoot, 'cmake/ofsl-module.cmake'), 'utf8');
const nativeModuleCmake = readFileSync(resolve(repoRoot, 'cmake/ofsl-native-module.cmake'), 'utf8');
const nativePlanCmake = readFileSync(resolve(repoRoot, 'cmake/ofsl-native-plan.cmake'), 'utf8');
const cmakeSource = `${rootCmake}\n${moduleCmake}\n${nativeModuleCmake}\n${nativePlanCmake}`;
const nativeBuildScript = readFileSync(resolve(repoRoot, 'scripts/native/build-module-native.mjs'), 'utf8');

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function targetBlock(targetName) {
  const lines = cmakeSource.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^\\s*(?:add_library|add_executable)\\(${escapeRegex(targetName)}(?=\\s|\\)|$)`).test(line));
  assert.notEqual(start, -1, `missing CMake target ${targetName}`);
  const end = lines.findIndex((line, index) => index > start && /^\s*(?:add_library|add_executable)\(/.test(line));
  return lines.slice(start, end === -1 ? lines.length : end).join('\n');
}

function assertTargetCallsHelper(targetName) {
  assert.match(
    targetBlock(targetName),
    new RegExp(`ofsl_apply_(?:msvc_reproducible|module(?:_sdk)?_includes)\\(${escapeRegex(targetName)}(?=\\s|\\))`),
    `${targetName} 的 MSVC compile/link/archive rules 必须接入包含 /Brepro 的统一 helper`,
  );
}

test('MSVC reproducible helper 覆盖 compile/path-map/link/archive 三类规则', () => {
  assert.match(cmakeSource, /function\(ofsl_apply_msvc_reproducible\s+target\)/);
  assert.match(cmakeSource, /target_compile_options\(\$\{target\}\s+PRIVATE\s+\/Brepro\s+\/experimental:deterministic\s+"\/pathmap:\$\{_ofsl_msvc_trim_root\}=\."\)/);
  assert.match(cmakeSource, /file\(TO_NATIVE_PATH\s+"\$\{OFSL_ROOT\}"\s+_ofsl_msvc_trim_root\)/);
  assert.doesNotMatch(cmakeSource, /\/d1trimfile/i);
  assert.match(cmakeSource, /target_link_options\(\$\{target\}\s+PRIVATE\s+\/Brepro\)/);
  assert.match(cmakeSource, /STATIC_LIBRARY_OPTIONS\s+"\/Brepro"/);
  assert.doesNotMatch(cmakeSource, /\/timestamp:0/i);
  assert.doesNotMatch(cmakeSource, /ZERO_AR_DATE/);
});

test('Native release 构建入口不得执行 post-link binary normalization', () => {
  assert.doesNotMatch(nativeBuildScript, /scrubAbsoluteBuildPaths/);
  assert.doesNotMatch(nativeBuildScript, /scrubbed absolute build path text/);
});

test('root runtime、foundation 与 module native targets 均接入 MSVC reproducible helper', () => {
  assert.match(nativePlanCmake, /function\(ofsl_native_runtime_target out_var\)\s+set\(\$\{out_var\} ofsl_runtime PARENT_SCOPE\)/u);
  assert.match(rootCmake, /ofsl_native_runtime_target\(_ofsl_runtime_target\)[\s\S]*?add_library\(\$\{_ofsl_runtime_target\} STATIC[\s\S]*?ofsl_apply_msvc_reproducible\(ofsl_runtime\)/u);
  for (const targetName of [
    '${_module_cpp_sdk_static_target}',
    '${_module_cpp_test_target}',
    '${_module_resource_test_target}',
    '${_module_typed_test_target}',
    '${_module_demo_target}',
  ]) {
    assertTargetCallsHelper(targetName);
  }
});

test('MSVC reproducible target graph 不包含 Node N-API addon', () => {
  assert.doesNotMatch(cmakeSource, /OFSL_BUILD_NODE_ADDON|Node_(?:EXECUTABLE|INCLUDE_DIR|LIBRARY)|node_api\.h|NAPI_VERSION/u);
  assert.doesNotMatch(cmakeSource, /ofsl_(?:foundation|\$\{module_name\})_node|addon\.cc|SUFFIX ".node"/u);
});

test('实际 OFSTD release profile 的每个 contract unit 均落入 /Brepro module rules', () => {
  assert.ok(ofstdReleaseUnits().includes('foundation'));
  assert.match(rootCmake, /foreach\(_library IN LISTS OFSL_NATIVE_LIBRARY_IDS\)\s+ofsl_add_native_library_group\(\$\{_library\}\)/u);
  assert.match(nativePlanCmake, /foreach\(_kind IN ITEMS shared static\)/u);
  assert.match(nativePlanCmake, /add_library\(\$\{_target\} \$\{_type\} \$\{_target_sources\}\)/u);
  assert.match(nativePlanCmake, /foreach\(_unit IN LISTS _units\)\s+ofsl_apply_module_sdk_includes\(\$\{_compile_target\} \$\{_unit\}\)/u);
  assert.match(nativePlanCmake, /add_library\(\$\{_compile_target\} OBJECT[\s\S]*?ofsl_apply_msvc_reproducible\(\$\{_target\}\)/u);
});
