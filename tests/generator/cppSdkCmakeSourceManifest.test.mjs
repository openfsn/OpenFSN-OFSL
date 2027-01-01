// 验证 v3 Header-Only C++ SDK 的 CMake 集成边界：禁止 .sources.json 与 _cpp_sdk_static 目标。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..', '..');

test('CMake 模块构建规则已切换为 Header-Only C++ SDK，不含 sources.json 收集器与静态 SDK 目标', () => {
  const moduleCmake = readFileSync(resolve(repoRoot, 'cmake', 'ofsl-module.cmake'), 'utf8');
  const targetsCmake = readFileSync(resolve(repoRoot, 'cmake', 'ofsl-module-targets.cmake'), 'utf8');
  const nativeModuleCmake = readFileSync(resolve(repoRoot, 'cmake', 'ofsl-native-module.cmake'), 'utf8');

  for (const [label, content] of [
    ['cmake/ofsl-module.cmake', moduleCmake],
    ['cmake/ofsl-module-targets.cmake', targetsCmake],
    ['cmake/ofsl-native-module.cmake', nativeModuleCmake],
  ]) {
    assert.doesNotMatch(content, /ofsl_collect_cpp_sdk_manifest_sources/u, `${label} 不得保留已淘汰的 sources.json 收集器`);
    assert.doesNotMatch(content, /\.sources\.json/u, `${label} 不得依赖 .sources.json`);
    assert.doesNotMatch(content, /_cpp_sdk_static/u, `${label} 不得构建已淘汰的 *_cpp_sdk_static 目标`);
  }

  assert.match(targetsCmake, /function\(ofsl_apply_module_sdk_includes target module_name\)/u);
  assert.match(targetsCmake, /\$\{OFSL_GENERATED_OUTPUT_ROOT\}\/cpp_sdk\/\$\{module_name\}/u);
  assert.match(nativeModuleCmake, /set\(_module_\$\{_kind\}_link_target \$\{_module_core_target\}\)/u);
});
