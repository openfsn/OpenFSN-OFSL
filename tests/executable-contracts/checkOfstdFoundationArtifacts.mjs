import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));
const outputLayout = resolveRunnerLayout({ sourceRoot });
const artifactPath = (path) => resolveOfslLayoutPath(outputLayout, path);

const foundationIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/foundation/foundation.json', import.meta.url), 'utf8'));

const artifacts = [
  'cpp/runtime/ofsn_abi.h',
  'dist/wasm/foundation/exports.cmake',
  'dist/ts/foundation/Foundation.ts',
  'dist/cpp_sdk/foundation/Foundation.hpp',
];

for (const artifact of artifacts) {
  const path = artifactPath(artifact);
  assert.equal(existsSync(path), true, `missing generated Foundation artifact: ${artifact}`);
  const source = readFileSync(path, 'utf8');
  assert.doesNotMatch(source, /\bofstd_/i, `${artifact} 不得形成第二 C ABI`);
  assert.doesNotMatch(source, /ofsn_foundation_(?:create|destroy|alloc|free)/, `${artifact} 不得包装既有全局符号`);
  assert.doesNotMatch(source, /ofsn_context_t|ofsn_context_/, `${artifact} Foundation 必须是无 Context leaf`);
}

const exportsSource = readFileSync(artifactPath('dist/wasm/foundation/exports.cmake'), 'utf8');
assert.doesNotMatch(exportsSource, /"_malloc"/);
assert.equal([...exportsSource.matchAll(/"_free"/g)].length, 0, 'v2 Foundation 不得导出 Emscripten runtime free');
const exported = [...exportsSource.matchAll(/"_(ofsn_[a-z0-9_]+)"/g)].map((match) => match[1]);
const expected = foundationIdl.contract.globalSymbols.map((symbol) => symbol.v2?.cSymbol ?? symbol.name);
assert.deepEqual(exported, expected, 'Foundation WASM export 必须精确采用 v2/global native-runtime projection');
assert.match(exportsSource, /"_ofsn_alloc"/);
assert.match(exportsSource, /"_ofsn_free"/);
assert.match(exportsSource, /"_ofsn_capability_query"/);

const runtimeSource = readFileSync(new URL('../../cpp/runtime/ofsn_runtime.cpp', import.meta.url), 'utf8');
for (const globalSymbol of foundationIdl.contract.globalSymbols) {
  const cSymbol = globalSymbol.v2?.cSymbol ?? globalSymbol.name;
  const headerSource = readFileSync(new URL(`../../cpp/runtime/ofsn_${globalSymbol.header}.h`, import.meta.url), 'utf8');
  assert.match(headerSource, new RegExp(`\\b${cSymbol}\\s*\\(`), `${cSymbol} 必须在 Foundation 头中声明`);
  assert.match(runtimeSource, new RegExp(`\\b${cSymbol}\\s*\\(`), `${cSymbol} 必须在唯一 Runtime 中定义`);
}
assert.doesNotMatch(runtimeSource, /\bofsn_abi_get_(?:version|capability_version)\s*\(/, 'Runtime 不得保留 v1 ABI 查询符号');

const sharedNativeDriver = readFileSync(new URL('../../tests/framework/native/json_line_driver.h', import.meta.url), 'utf8');
assert.match(sharedNativeDriver, /\bofsn_status_message_get\s*\(/, 'active Native driver 必须使用 v2 status 文本查询');
assert.match(sharedNativeDriver, /\bofsn_status_name_get\s*\(/, 'active Native driver 必须使用 v2 status 名称查询');
assert.doesNotMatch(sharedNativeDriver, /\bofsn_status_(?:get|message|name)\s*\(/, 'active Native driver 不得调用旧 status surface');

console.log('[OFSTD Foundation artifacts] active TS/C++ facade and ABI constraints passed');
