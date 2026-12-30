import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createDirectStringMatrix,
  getMatrixFunction,
  renderMatrixTemplate,
} from './directStringFixture.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const context = createDirectStringMatrix();

function renderOwner(contextValue, functionName) {
  const part = contextValue.tsSdkOwnerParts.find((owner) =>
    owner.functions.some((fn) => fn.name === functionName));
  assert.ok(part, `v2 TypeScript owner 必须包含 ${functionName}`);
  const failures = [];
  const output = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...contextValue,
    tsSdkOwnerPart: part,
  }, failures);
  assert.deepEqual(failures, [], 'v2 TypeScript owner 必须可渲染');
  return output;
}

test('C boundary 必须在进入 Core anchor 前拒绝平台不可承载的 string 长度', () => {
  const fn = getMatrixFunction(context, 'string');
  const body = fn.cAbi.glueBody;
  const guard = body.search(/text_len\s*>\s*(?:SIZE_MAX|static_cast<std::uint64_t>\(std::numeric_limits<std::size_t>::max\(\)\))/);
  assert.ok(guard >= 0, '缺少 text_len 到 size_t 的显式上界检查');
  const coreCall = body.indexOf(`${fn.generatedCoreAnchor}(`);
  assert.ok(coreCall > guard, '长度检查必须先于 generated Core anchor');
  assert.match(body.slice(guard, coreCall), /OFSN_ERR_RESOURCE_EXHAUSTED/, '平台无法承载的长度必须映射为资源耗尽');
});

test('C boundary 必须在调用 Core 前严格校验 direct string UTF-8', () => {
  const fn = getMatrixFunction(context, 'string');
  const body = fn.cAbi.glueBody;
  const validation = body.search(/(?:is_valid_utf8|validate_utf8|valid_utf8|utf8_valid|strict_utf8)\s*\(/i);
  const coreCall = body.indexOf(`${fn.generatedCoreAnchor}(`);
  assert.ok(validation >= 0, '缺少共享 strict UTF-8 validator 调用');
  assert.ok(coreCall >= 0 && validation < coreCall, 'UTF-8 输入验证必须先于 Core 调用');
  assert.match(body.slice(validation, coreCall), /OFSN_ERR_INVALID_ARG/, '非法 UTF-8 输入必须映射为 INVALID_ARG');
});

test('普通 string 返回必须把原始输出 carrier 转交给 generated Core anchor', () => {
  const fn = getMatrixFunction(context, 'string');
  const body = fn.cAbi.glueBody;
  const coreCall = body.indexOf(`${fn.generatedCoreAnchor}(`);
  assert.ok(coreCall >= 0, 'string 输出必须通过 generated Core anchor');
  assert.match(body.slice(coreCall), /out_buf,\s*out_cap,\s*out_len\);/, 'V2 输出必须保留 buffer/capacity/length carrier');
});

test('optional string 的 presence carrier 必须经 V2 Core anchor 返回', () => {
  const fn = getMatrixFunction(context, 'optionalString');
  const body = fn.cAbi.glueBody;
  const presenceGuard = body.indexOf('if (out_present == nullptr)');
  const coreCall = body.indexOf(`${fn.generatedCoreAnchor}(`);
  assert.ok(presenceGuard >= 0 && presenceGuard < coreCall, 'out_present 必须在 Core 调用前验证');
  assert.match(body.slice(coreCall), /out_buf,\s*out_cap,\s*out_len,\s*out_present\);/, 'V2 optional output 必须连同 presence carrier 转交 Core');
});

test('严格 UTF-8 oracle 必须区分合法 Unicode、embedded NUL 与非法字节序列', () => {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const valid = [
    new Uint8Array(),
    new Uint8Array([0x61, 0x00, 0x62]),
    new Uint8Array([0xe4, 0xb8, 0xad]),
    new Uint8Array([0xf0, 0x9f, 0x98, 0x80]),
  ];
  const invalid = [
    new Uint8Array([0x80]),
    new Uint8Array([0xc2]),
    new Uint8Array([0xc0, 0xaf]),
    new Uint8Array([0xed, 0xa0, 0x80]),
    new Uint8Array([0xf4, 0x90, 0x80, 0x80]),
  ];
  for (const value of valid) assert.doesNotThrow(() => decoder.decode(value));
  for (const value of invalid) assert.throws(() => decoder.decode(value), TypeError);
});

test('TS v2 owner 必须把 direct string 编码为 UTF-8 carrier 并走 runtime', () => {
  const ts = renderOwner(context, 'string');
  assert.match(ts, /const textUtf8 = OFSL_TEXT_ENCODER\.encode\(text\)/, 'direct string 必须以 UTF-8 carrier 入 WASM runtime');
  assert.match(ts, /wasm\.callNoHandle\('ofsn_direct_string_string_read', \[textUtf8\], 'string'\)/, 'string 输出必须使用 V2 runtime carrier');
  assert.match(renderMatrixTemplate(context, 'generator/templates/ts_sdk/sdk.ejs'), /export \{ DirectStringMatrix \} from '\.\/owners\//, 'sdk.ejs 必须保持 V2 owner barrel');
});
