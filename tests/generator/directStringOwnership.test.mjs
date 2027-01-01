import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  createDirectStringMatrix,
  renderMatrixTemplate,
} from './directStringFixture.mjs';

const ownerPath = 'scripts/generator/lib/emit-context.mjs';
const marshalPath = 'scripts/generator/lib/emit-context-sdk-input-marshal.mjs';
const cppPath = 'scripts/generator/lib/emit-context-sdk-methods.mjs';
const cppV2Path = 'scripts/generator/lib/emit-context-sdk-v2-cpp-methods.mjs';
const modelPath = 'scripts/generator/lib/emit-context-sdk-model.mjs';
const preamblePath = 'scripts/generator/lib/emit-context-sdk-preamble.mjs';
const emitContextPath = 'scripts/generator/lib/emit-context.mjs';
const utf8HeaderPath = 'cpp/runtime/ofsn_utf8.h';
const cHeaderTemplatePath = 'generator/templates/c_api/header.ejs';
const wasmExportsTemplatePath = 'generator/templates/wasm/exports.cmake.ejs';

test('marshalKind 与 C 输入指针类型必须只由共享 carrier owner 分类', async () => {
  const owner = await readFile(ownerPath, 'utf8');
  const marshal = await readFile(marshalPath, 'utf8');
  assert.match(owner, /marshalKind:\s*'string'/);
  assert.match(owner, /cInputPointerType:\s*'char'/);
  assert.match(marshal, /const marshalKind = param\.marshalKind/);
  assert.doesNotMatch(marshal, /param\.abiKind === 'string'|param\.isBufferInput/);
});

test('C++ C 调用 carrier 不得绕过 marshalKind 再按 abiKind 猜测 string', async () => {
  const source = await readFile(cppV2Path, 'utf8');
  const body = functionBody(source, 'function buildCppInputMarshalLines');
  assert.doesNotMatch(body, /param\.abiKind === 'string'\s*\?\s*`reinterpret_cast<const char\*>/);
  assert.match(body, /param\.(?:marshalKind|cInputPointerType)/);
});

test('SDK methods facade 必须低于 32 KiB，并把纯 target model 与 preamble 拆到单向职责模块', async () => {
  const facade = await readFile(cppPath);
  const model = await readFile(modelPath);
  const preamble = await readFile(preamblePath);
  assert.ok(facade.byteLength <= 32 * 1024, `SDK methods facade 为 ${facade.byteLength} bytes，超过 32 KiB`);
  assert.ok(model.byteLength < 40 * 1024, `SDK target model 为 ${model.byteLength} bytes，超过 40 KiB`);
  assert.ok(preamble.byteLength < 40 * 1024, `SDK preamble 为 ${preamble.byteLength} bytes，超过 40 KiB`);
  const facadeSource = facade.toString('utf8');
  assert.match(facadeSource, /from ['"]\.\/emit-context-sdk-model\.mjs['"]/);
  assert.doesNotMatch(model.toString('utf8'), /from ['"]\.\/emit-context-sdk-methods\.mjs['"]/, 'model 不得反向 import facade 形成循环依赖');
  assert.doesNotMatch(preamble.toString('utf8'), /from ['"]\.\/emit-context-sdk-methods\.mjs['"]/, 'preamble 不得反向 import facade 形成循环依赖');
});

test('SDK methods facade 的既有公共 exports 必须保持稳定', async () => {
  const facade = await readFile(cppPath, 'utf8');
  const emitContext = await readFile(emitContextPath, 'utf8');
  for (const symbol of ['buildSdkMethodModel', 'buildTypescriptInlinePreamble', 'buildCanonicalJsonTypesLiteral']) {
    assert.match(`${facade}\n${emitContext}`, new RegExp(`(?:export\\s+(?:function\\s+)?|export\\s*\\{[^}]*\\b)${symbol}`), `${symbol} facade export 不得消失`);
  }
});

test('UTF-8 validator 必须保持 header-only internal linkage', async () => {
  const header = await readFile(utf8HeaderPath, 'utf8');
  assert.match(header, /inline\s+bool\s+strict_utf8_sequence_width\s*\(/);
  assert.match(header, /inline\s+bool\s+is_valid_utf8\s*\(/);
  assert.doesNotMatch(header, /extern\s+"C"|OFSN_EXPORT|__declspec\s*\(dllexport\)|visibility\s*\(\s*"default"/);
});

test('UTF-8 validator 不得泄漏到公共 C header 或 WASM exports', async () => {
  const context = createDirectStringMatrix();
  const publicHeader = renderMatrixTemplate(context, cHeaderTemplatePath);
  const wasmExports = renderMatrixTemplate(context, wasmExportsTemplatePath);
  const headerTemplate = await readFile(cHeaderTemplatePath, 'utf8');
  const wasmTemplate = await readFile(wasmExportsTemplatePath, 'utf8');
  for (const [label, source] of [
    ['rendered C header', publicHeader],
    ['rendered WASM exports', wasmExports],
    ['C header template', headerTemplate],
    ['WASM exports template', wasmTemplate],
  ]) {
    assert.doesNotMatch(source, /ofsn_[A-Za-z0-9_]*utf8|is_valid_utf8|strict_utf8_sequence_width/i, `${label} 不得暴露 UTF-8 validator 符号`);
  }
});

function functionBody(source, marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `必须找到 ${marker}`);
  const next = source.indexOf('\nfunction ', start + marker.length);
  return source.slice(start, next === -1 ? source.length : next);
}
