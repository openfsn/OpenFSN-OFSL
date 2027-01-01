import assert from 'node:assert/strict';
import test from 'node:test';
import { OfslWasmModule } from '@openfsn/ofsl-runtime';

import {
  collectChecks,
  createDirectStringMatrix,
  directStringCases,
  getMatrixFunction,
} from './directStringFixture.mjs';

const context = createDirectStringMatrix();
const targetChecks = {
  ts: checkTs,
  cpp_sdk: checkCpp,
};

for (const [caseName] of directStringCases) {
  for (const authorized of [false, true]) {
    const routeName = authorized ? 'authorized' : '普通';
    const fn = getMatrixFunction(context, caseName, authorized);

    test(`string 输入 × ${caseName} 返回的 C ABI 必须保持 char pointer + length（${routeName}）`, () => {
      assert.equal(fn.cAbi.requiresAuth, authorized);
      if (authorized) {
        assert.equal(fn.cAbi.prototypeParams[0], 'const ofsn_context_t* context');
      }
      assert.deepEqual(fn.cAbi.params[0].cDecls, ['const char* text', 'uint64_t text_len']);
      if (fn.cAbi.returns.isOptionalReturn) {
        assert.ok(fn.cAbi.returns.cDecls.includes('int32_t* out_present'));
      }
    });

    for (const [target, check] of Object.entries(targetChecks)) {
      test(`string 输入 × ${caseName} 返回必须闭合 ${target} carrier（${routeName}）`, () => {
        assert.deepEqual(check(fn, authorized), []);
      });
    }
  }
}

test('V2 optional bytes/string SDK body 必须把 presence 语义传给唯一 callNoHandle', () => {
  for (const [caseName, kind] of [['optionalBytes', 'bytes'], ['optionalString', 'string']]) {
    const fn = getMatrixFunction(context, caseName, false);
    assert.match(
      fn.cAbi.sdk.v2WasmBody,
      new RegExp(`callNoHandle\\('${escapeRegExp(fn.cAbi.cName)}',[\\s\\S]*\\{\\s*kind:\\s*'${kind}',\\s*optional:\\s*true\\s*\\}`),
      `${fn.name} 必须向 V2 runtime 传递 optional presence 合约`,
    );
  }
});

test('WASM runtime 的 optional bytes/string 必须区分 absent null 与 present 原值', async () => {
  for (const [caseName, kind] of [['optionalBytes', 'bytes'], ['optionalString', 'string']]) {
    const fn = getMatrixFunction(context, caseName, false);
    const outputBytes = kind === 'string' ? new TextEncoder().encode('运行时结果') : new Uint8Array([5, 0, 255]);
    const absent = createOptionalBufferRuntime(fn, outputBytes, 0);
    assert.equal(await absent.wasm.callNoHandle(
      fn.cAbi.cName,
      [new TextEncoder().encode('hello')],
      { kind, optional: true },
    ), null);

    const present = createOptionalBufferRuntime(fn, outputBytes, 1);
    const value = await present.wasm.callNoHandle(
      fn.cAbi.cName,
      [new TextEncoder().encode('hello')],
      { kind, optional: true },
    );
    if (kind === 'string') assert.equal(value, '运行时结果');
    else assert.deepEqual(value, outputBytes);
  }
});

function createOptionalBufferRuntime(fn, outputBytes, presence) {
  const heap = new Uint8Array(new ArrayBuffer(64 * 1024));
  const view = new DataView(heap.buffer);
  let next = 8;
  let calls = 0;
  const exports = {
    ofsn_alloc(size) {
      const pointer = next;
      next += Math.max(Number(size), 1) + 8;
      return pointer;
    },
    ofsn_free() {},
    [fn.cAbi.cName](...args) {
      calls += 1;
      const outputCount = fn.cAbi.returns.cDecls.length;
      const inputArgs = args.slice(0, -outputCount);
      const outputArgs = args.slice(-outputCount);
      const [inputPointer, inputLength] = inputArgs;
      assert.deepEqual(
        [...heap.slice(Number(inputPointer), Number(inputPointer) + Number(inputLength))],
        [...new TextEncoder().encode('hello')],
      );
      const [outputPointer, , lengthPointer, presencePointer] = outputArgs;
      view.setBigUint64(Number(lengthPointer), BigInt(outputBytes.length), true);
      view.setInt32(Number(presencePointer), presence, true);
      if (presence === 1 && outputPointer !== 0) heap.set(outputBytes, Number(outputPointer));
      return 0;
    },
  };
  const wasm = new OfslWasmModule('direct_string_matrix', { HEAPU8: heap, exports, ptrSize: 4 });
  return { wasm, calls: () => calls };
}

function commonChecks(source, cName) {
  return [
    ['不得生成 unsupported bridge', () => assert.doesNotMatch(source, /OFSN_ERR_NOT_SUPPORTED|NotImplemented|not supported/i)],
    ['必须调用正确 C 符号', () => assert.match(source, new RegExp(escapeRegExp(cName)))],
  ];
}

function checkTs(fn, authorized) {
  const source = fn.cAbi.sdk.v2WasmBody;
  const checks = [
    ...commonChecks(source, cFunctionName(fn)),
    ['string 必须先编码为 UTF-8 carrier 并传入 V2 runtime', () => assert.match(
      source,
      /textUtf8\s*=\s*OFSL_TEXT_ENCODER\.encode\(text\)[\s\S]*callNoHandle[\s\S]*textUtf8/,
    )],
  ];
  addOptionalCheck(checks, fn, 'TS/WASM', source, tsOptionalPattern(fn));
  addAuthCheck(checks, authorized, 'TS/WASM', source, /\[\s*context\s*,/);
  return collectChecks(checks);
}

function checkCpp(fn, authorized) {
  const source = fn.cAbi.sdk.cppBody;
  const checks = [
    ...commonChecks(source, cFunctionName(fn)),
    ['C++ C 调用必须经 copyInString 传 const char* carrier', () => assert.match(source, /copyInString\(text, &ofsl_text_buf_, &ofsl_text_len_\)[\s\S]*ofsl_text_buf_,\s*ofsl_text_len_/)],
  ];
  addOptionalCheck(checks, fn, 'C++', source, /callOptionalBytesOutput|ofsl_out_present_/);
  addAuthCheck(checks, authorized, 'C++', source, /context\.(?:nativeHandle|native)\(\)/);
  return collectChecks(checks);
}

function addOptionalCheck(checks, fn, target, source, pattern) {
  if (!fn.cAbi.returns.isOptionalReturn) return;
  checks.push([`${target} 必须保留 optional presence 语义`, () => assert.match(source, pattern)]);
}

function addAuthCheck(checks, authorized, target, source, pattern) {
  if (!authorized) return;
  checks.push([`${target} 必须在实际调用层传递公开 context`, () => assert.match(source, pattern)]);
}

function tsOptionalPattern(fn) {
  const kind = fn.cAbi.returns.abiKind === 'scalar'
    ? 'int32'
    : fn.cAbi.returns.abiKind === 'utf8_json'
      ? 'utf8_json'
      : fn.cAbi.returns.abiKind;
  return new RegExp(`\\{\\s*kind:\\s*'${kind}',\\s*optional:\\s*true\\s*\\}`);
}

function cFunctionName(fn) {
  return fn.cAbi.cName;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
