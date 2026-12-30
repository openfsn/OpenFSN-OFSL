import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const cmakeModule = readText('cmake/ofsl-native-module.cmake');
const memoryCollector = cmakeModule.match(
  /function\(ofsl_collect_ofstd_memory_sources out_var\)([\s\S]*?)endfunction\(\)/,
);

assert.ok(memoryCollector, 'CMake 必须定义 OFSTD Memory source collector');
assert.match(
  memoryCollector[1],
  /ofsl_collect_module_core_sources\(memory_buffer _ofstd_memory_core_sources\)/,
  'OFSTD MemoryBuffer collector 必须复用通用 Core source collector',
);
assert.match(
  memoryCollector[1],
  /\$\{_ofstd_memory_core_sources\}/,
  'OFSTD MemoryBuffer collector 必须把通用 Core source 集合并入依赖',
);
assert.doesNotMatch(
  memoryCollector[1],
  /cpp\/core\/memory_buffer\/memory_buffer_(?:core|generated_core_anchor)\.cpp/,
  'OFSTD MemoryBuffer collector 不得维护第二份硬编码 Core source 清单',
);
assert.ok(
  existsSync(resolve(repoRoot, 'cpp/core/memory_buffer/memory_buffer_generated_core_anchor.cpp')),
  'MemoryBuffer generated Core anchor 必须存在于通用 Core source 集合',
);

console.log('OFSTD_NATIVE_SOURCE_CLOSURE memory_buffer=collector+generated_core_anchor');

function readText(relativePath) {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8');
}
