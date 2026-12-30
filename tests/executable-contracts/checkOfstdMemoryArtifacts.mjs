import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildCAbiInputLowering } from '../../scripts/generator/lib/emit-context-c-abi-body.mjs';
import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';

const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));
const outputLayout = resolveRunnerLayout({ sourceRoot });
const readOutputArtifact = (path) => readFileSync(resolveOfslLayoutPath(outputLayout, path), 'utf8');
const readShardedCApiGlue = (unit, path) => {
  const entry = readOutputArtifact(path);
  const parts = [...entry.matchAll(/^#include\s+"([^"]+\.part-\d+\.cpp)"/gm)]
    .map((match) => readOutputArtifact(`dist/cpp/${unit}/${match[1]}`));
  return [entry, ...parts].join('\n');
};

const bufferSource = readFileSync(new URL('../../ofsl/dsl/modules/memory_buffer/memory_buffer.ofsl.ts', import.meta.url), 'utf8');
const bufferIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/memory_buffer/memory_buffer.json', import.meta.url), 'utf8'));
const bufferHeader = readFileSync(new URL('../../cpp/c_api/ofsn_memory_buffer.h', import.meta.url), 'utf8');
const bufferCApiGlue = readShardedCApiGlue('memory_buffer', 'dist/cpp/memory_buffer/memory_buffer_c_api.cpp');

const textCodecSource = readFileSync(new URL('../../ofsl/dsl/modules/text_codec/text_codec.ofsl.ts', import.meta.url), 'utf8');
const textCodecIdl = JSON.parse(readFileSync(new URL('../../ofsl/idl/text_codec/text_codec.json', import.meta.url), 'utf8'));
const textCodecHeader = readFileSync(new URL('../../cpp/c_api/ofsn_text_codec.h', import.meta.url), 'utf8');
const textCodecCApiGlue = readShardedCApiGlue('text_codec', 'dist/cpp/text_codec/text_codec_c_api.cpp');

assert.match(bufferSource, /@ofsl\.lifecycle create=bufferCreate destroy=bufferDestroy ownerCleanup=ownerCleanup/);
assert.match(textCodecSource, /@ofsl\.lifecycle create=textDecoderCreate destroy=textDecoderDestroy ownerCleanup=ownerCleanup/);
assert.deepEqual(Object.keys(bufferIdl.services.MemoryBuffer.functions), [
  'bytesCopy', 'bytesMove', 'bytesFill', 'bytesCompare', 'bytesEqual', 'bytesFind', 'bytesSecureZero',
  'bufferCreate', 'bufferCreateCopy', 'bufferDestroy', 'bufferGetSize', 'bufferGetCapacity', 'bufferGetMaxSize', 'bufferClear',
  'bufferReserve', 'bufferResize', 'bufferAssign', 'bufferAppend', 'bufferInsert', 'bufferErase', 'bufferRead',
  'ownerCleanup',
]);
assert.deepEqual(Object.keys(textCodecIdl.services.TextCodec.functions), [
  'utf8Validate', 'utf8IsAscii', 'utf8GetCodePointCount', 'utf8DecodeNext', 'utf8EncodeCodePoint', 'utf8Compare',
  'encodingEncode', 'encodingDecode',
  'stringNormalize', 'stringConvertCase', 'stringTrim', 'stringEqualsIgnoreCase', 'stringCompareIgnoreCase',
  'utf8HasCodePointProperty', 'stringToCodePoints', 'stringFromCodePoints',
  'textCodecDecode', 'textCodecEncode', 'textCodecResolveLabel', 'textCodecListLabels',
  'textDecoderCreate', 'textDecoderDestroy', 'textDecoderDecodeChunk', 'textDecoderFlush',
  'ownerCleanup',
  'base32Encode', 'base32Decode', 'percentEncode', 'percentDecode',
  'decoderStreamCreateBounded', 'encoderStreamCreate', 'encoderStreamEncodeChunk', 'encoderStreamFlush', 'encoderStreamDestroy',
]);
assert.equal(bufferIdl.types.Buffer.kind, 'resource');
assert.deepEqual(bufferIdl.types.Buffer.lifecycle, { create: 'bufferCreate', destroy: 'bufferDestroy', ownerCleanup: 'ownerCleanup' });
assert.equal(textCodecIdl.types.TextDecoderStream.kind, 'resource');
assert.deepEqual(textCodecIdl.types.TextDecoderStream.lifecycle, { create: 'textDecoderCreate', destroy: 'textDecoderDestroy', ownerCleanup: 'ownerCleanup' });
assert.deepEqual(Object.fromEntries([
  'bytesSecureZero', 'bufferCreateCopy',
].map((name) => [name, bufferIdl.services.MemoryBuffer.functions[name].cSymbol])), {
  bytesSecureZero: 'ofsn_memory_bytes_secure_clear',
  bufferCreateCopy: 'ofsn_memory_buffer_copy_create',
}, 'MemoryBuffer rename 必须遵循已冻结 subject/verb C projection');
assert.equal(textCodecIdl.services.TextCodec.functions.utf8DecodeNext.cSymbol, 'ofsn_memory_utf8_decode',
  'TextCodec rename 必须遵循已冻结 subject/verb C projection');
for (const symbol of [
  'ofsn_memory_bytes_copy', 'ofsn_memory_bytes_move', 'ofsn_memory_bytes_secure_clear',
  'ofsn_memory_buffer_create', 'ofsn_memory_buffer_copy_create', 'ofsn_memory_buffer_destroy', 'ofsn_memory_buffer_read',
  'ofsn_memory_buffer_owner_cleanup',
]) assert.match(bufferHeader, new RegExp(`\\b${symbol}\\b`));
for (const symbol of [
  'ofsn_memory_utf8_validate', 'ofsn_memory_utf8_decode',
  'ofsn_memory_encoding_encode', 'ofsn_memory_encoding_decode',
  'ofsn_memory_text_codec_decode', 'ofsn_memory_text_codec_encode',
  'ofsn_memory_text_codec_label_resolve', 'ofsn_memory_text_codec_label_list',
  'ofsn_memory_text_decoder_stream_create', 'ofsn_memory_text_decoder_stream_destroy',
  'ofsn_memory_text_decoder_stream_decode', 'ofsn_memory_text_decoder_stream_flush',
  'ofsn_text_codec_owner_cleanup',
]) assert.match(textCodecHeader, new RegExp(`\\b${symbol}\\b`));
for (const legacySymbol of [
  'ofsn_memory_bytes_secure_zero', 'ofsn_memory_buffer_create_copy', 'ofsn_memory_utf8_decode_next',
]) {
  assert.doesNotMatch(bufferHeader, new RegExp(`\\b${legacySymbol}\\b`), `${legacySymbol} 不得绕过冻结 closed verb 留在 v2 C header`);
  assert.doesNotMatch(textCodecHeader, new RegExp(`\\b${legacySymbol}\\b`), `${legacySymbol} 不得绕过冻结 closed verb 留在 v2 C header`);
}
const textCodecCoreSource = readFileSync(new URL('../../cpp/core/text_codec/text_codec_utf8_core.cpp', import.meta.url), 'utf8');
assert.match(textCodecCoreSource, /checkedMultiply\(checkedAdd\(input\.size\(\), 2\) \/ 3, 4\)/);
const bytesLowering = buildCAbiInputLowering({
  params: [{ marshalKind: 'buffer', cName: 'input', cppValueName: 'input_value' }],
});
assert.match(bytesLowering.inputTransportGuards, /input_len > static_cast<std::uint64_t>\(std::numeric_limits<std::size_t>::max\(\)\)/);
for (const [idlDoc, glue] of [[bufferIdl, bufferCApiGlue], [textCodecIdl, textCodecCApiGlue]]) {
  for (const { symbol, carriers } of collectLengthCarriers(idlDoc)) {
    const offset = glue.indexOf(`${symbol}(`);
    assert.notEqual(offset, -1, `missing C ABI glue for ${symbol}`);
    const body = glue.slice(offset, offset + 3000);
    for (const carrier of carriers) {
      assert.match(body, new RegExp(`${carrier}_len > static_cast<std::uint64_t>\\(std::numeric_limits<std::size_t>::max\\(\\)\\)`), `${symbol} 的 ${carrier} 必须在 pending Core skeleton 前拒绝 size_t 溢出`);
    }
  }
}
assert.match(textCodecHeader, /#define OFSN_TEXT_CODEC_UTF8_REJECT_NUL \(1\)/);
assert.doesNotMatch(bufferHeader, /ofstd_/i);
assert.doesNotMatch(textCodecHeader, /ofstd_/i);

for (const path of [
  'dist/ts/memory_buffer/MemoryBuffer.ts',
  'dist/cpp_sdk/memory_buffer/MemoryBuffer.hpp',
  'dist/wasm/memory_buffer/exports.cmake',
  'dist/ts/text_codec/TextCodec.ts',
  'dist/cpp_sdk/text_codec/TextCodec.hpp',
  'dist/wasm/text_codec/exports.cmake',
]) readOutputArtifact(path);

console.log('[OFSTD MemoryBuffer/TextCodec artifacts] 单一生成链与 active TS/C++ target 闭合');

function collectLengthCarriers(idlDocument) {
  return Object.values(idlDocument.services ?? {}).flatMap((service) => Object.values(service.functions ?? {}).flatMap((fn) => {
    const carriers = (fn.params ?? []).filter((param) => param.direction !== 'out' && usesLengthCarrier(param.type, idlDocument.types))
      .map((param) => toSnakeCase(param.name));
    return carriers.length === 0 ? [] : [{ symbol: fn.cSymbol, carriers }];
  }));
}

function usesLengthCarrier(type, types) {
  const name = type?.type;
  if (['bytes', 'string', 'array', 'set', 'map', 'optional'].includes(name)) return true;
  const named = types?.[name];
  return named?.kind === 'struct';
}

function toSnakeCase(name) {
  return String(name).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}
