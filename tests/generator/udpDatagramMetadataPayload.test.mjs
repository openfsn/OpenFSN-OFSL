import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';

import {
  buildOperationModel,
  operationMetadataPayloadModel,
  operationResultKind,
} from '../../scripts/generator/lib/operation-model.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const outputRoot = resolve(repoRoot, 'temp', 'network-v2', 'udp-datagram-metadata-payload');
const compileRoot = resolve(outputRoot, 'compile');
const generateRoot = resolve(outputRoot, 'generate');

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function filesUnder(path) {
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name));
}

test('分类按类型结构与 alias 展开，不依赖模块或类型名称', () => {
  const namedTypes = {
    RawCarrier: { kind: 'alias', target: { type: 'bytes' } },
    ArbitraryEnvelope: {
      kind: 'struct',
      name: 'ArbitraryEnvelope',
      fields: [
        { name: 'sequence', logicalType: { type: 'uint32' } },
        { name: 'body', logicalType: { type: 'RawCarrier' } },
      ],
    },
    EnvelopeAlias: { kind: 'alias', target: { type: 'ArbitraryEnvelope' } },
  };
  const cAbi = {
    returns: {
      abiKind: 'utf8_json',
      logicalType: { type: 'EnvelopeAlias' },
      publicTypes: { cpp: 'ArbitraryEnvelope', ts: 'ArbitraryEnvelope' },
    },
  };

  assert.equal(operationResultKind(cAbi, namedTypes), 'metadata_payload');
  assert.deepEqual(operationMetadataPayloadModel(cAbi, namedTypes), {
    shape: 'struct',
    typeName: 'ArbitraryEnvelope',
    publicTypes: cAbi.returns.publicTypes,
    rawField: { name: 'body', cppName: 'body', logicalType: { type: 'RawCarrier' } },
    metadataFields: [{ name: 'sequence', cppName: 'sequence', logicalType: { type: 'uint32' } }],
    infoTakeSuffix: 'info_json',
    payloadTakeSuffix: 'payload_bytes',
  });

  namedTypes.ArbitraryEnvelope.fields.push({ name: 'secondBody', logicalType: { type: 'bytes' } });
  assert.equal(operationResultKind(cAbi, namedTypes), 'json');
});

test('generic async operation model owns stable mechanical symbols and flat aliases', () => {
  const model = buildOperationModel({
    moduleName: 'network_udp',
    functionName: 'read',
    cSymbol: 'ofsn_udp_socket_read',
    resultKind: 'metadata_payload',
    metadataPayload: { infoTakeSuffix: 'info_json', payloadTakeSuffix: 'payload_bytes' },
  });
  assert.deepEqual(model.symbols, {
    start: 'ofsn_udp_socket_read',
    poll: 'ofsn_udp_socket_read_operation_poll',
    take: 'ofsn_udp_socket_read_operation_take_info_json',
    payloadTake: 'ofsn_udp_socket_read_operation_take_payload_bytes',
    cancel: 'ofsn_udp_socket_read_operation_cancel',
    destroy: 'ofsn_udp_socket_read_operation_destroy',
  });
  assert.equal(model.startSymbol, model.symbols.start);
  assert.equal(model.pollSymbol, model.symbols.poll);
  assert.equal(model.takeSymbol, model.symbols.take);
  assert.equal(model.payloadTakeSymbol, model.symbols.payloadTake);
  assert.equal(model.cancelSymbol, model.symbols.cancel);
  assert.equal(model.destroySymbol, model.symbols.destroy);

  const bytesModel = buildOperationModel({
    moduleName: 'network_tcp',
    functionName: 'read',
    cSymbol: 'ofsn_tcp_socket_read',
    resultKind: 'bytes',
  });
  assert.deepEqual(Object.keys(bytesModel.symbols), ['start', 'poll', 'take', 'cancel', 'destroy']);
  assert.equal(bytesModel.payloadTakeSymbol, null);
});

test('单 raw bytes 字段 struct async return 通用投影为 metadata JSON + payload 双通道', { timeout: 60_000 }, () => {
  rmSync(outputRoot, { recursive: true, force: true });
  try {
    const compile = runReleaseProcess(process.execPath, [
      resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
      resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_udp', 'network_udp.ofsl.ts'),
      '--profile', 'v2',
      '--out-dir', compileRoot,
    ], { cwd: repoRoot, windowsHide: true });
    assert.equal(compile.status, 0, outputOf(compile));
    const idlPath = resolve(compileRoot, 'ofsl', 'idl', 'network_udp', 'network_udp.json');
    const generate = runReleaseProcess(process.execPath, [
      resolve(repoRoot, 'scripts', 'generator', 'generate-from-idl.mjs'),
      idlPath,
      '--module', 'network_udp',
      '--out-dir', generateRoot,
    ], { cwd: repoRoot, windowsHide: true });
    assert.equal(generate.status, 0, outputOf(generate));

    const files = filesUnder(generateRoot);
    const cHeader = readFileSync(files.find((path) => path.endsWith('ofsn_network_udp.h')), 'utf8');
    const nativeDefPath = files.find((path) => path.endsWith('ofsn_network_udp.def'));
    const wasmExportsPath = files.find((path) => /(?:dist|gen)[\\/]wasm[\\/]network_udp[\\/]exports\.cmake$/u.test(path));
    assert.ok(nativeDefPath, 'Generator 必须产出 UDP Native DEF');
    assert.ok(wasmExportsPath, 'Generator 必须产出 UDP WASM exports');
    const nativeDef = readFileSync(nativeDefPath, 'utf8');
    const wasmExports = readFileSync(wasmExportsPath, 'utf8');
    const generatedCore = files
      .filter((path) => /(?:dist|gen)[\\/]cpp[\\/]network_udp[\\/].*\.cpp$/u.test(path))
      .map((path) => readFileSync(path, 'utf8')).join('\n');
    const tsOwner = readFileSync(files.find((path) => /owners[\\/].*UDPSocket\.ts$/u.test(path)), 'utf8');
    const cppSdk = files
      .filter((path) => /(?:dist|gen)[\\/]cpp_sdk[\\/]network_udp[\\/]owners[\\/].*\.(?:hpp|inl)$/u.test(path))
      .map((path) => readFileSync(path, 'utf8')).join('\n');
    const payloadTakeSymbol = 'ofsn_udp_socket_read_operation_take_payload_bytes';

    assert.match(cHeader, /ofsn_udp_socket_read_operation_take_info_json\(/u);
    assert.match(cHeader, new RegExp(`\\b${payloadTakeSymbol}\\(`, 'u'));
    assert.equal((nativeDef.match(new RegExp(`^${payloadTakeSymbol}$`, 'gmu')) ?? []).length, 1,
      'Native export surface 必须精确包含 metadata-payload carrier');
    assert.equal((wasmExports.match(new RegExp(`"_${payloadTakeSymbol}"`, 'gu')) ?? []).length, 1,
      'WASM export surface 必须精确包含 metadata-payload carrier');
    assert.doesNotMatch(cHeader, /ofsn_udp_socket_read_operation_take_json\(/u);
    assert.doesNotMatch(cHeader, /base64/i);
    assert.equal((generatedCore.match(/operation_status = ofsl::network_udp::read\(/gu) ?? []).length, 1);
    assert.match(generatedCore, /operation->output\.data\(\)[\s\S]*operation->payload_output\.data\(\)/u);

    assert.match(tsOwner, /const metadata = JSON\.parse\([\s\S]*as Omit<UDPDatagram, 'payload'>;/u);
    assert.match(tsOwner, /return \{ \.\.\.metadata, payload \} as UDPDatagram;/u);
    assert.doesNotMatch(tsOwner, /Base64|base64/u);
    assert.match(cppSdk, /decodeUDPDatagramWire\(ofsl_info_\.view\(\), ::openfsn::detail::mv\(ofsl_payload_\), ofsl_decoded_\)/u);
    assert.match(cppSdk, /decodeStructField\(ofsl_root_, "peer"/u);
    assert.match(cppSdk, /decodeStructField\(ofsl_root_, "truncated"/u);
    assert.doesNotMatch(cppSdk, /decodeStructField\(ofsl_root_, "payload"/u, 'metadata descriptor/JSON 不得携带 raw payload');
  } finally {
    rmSync(outputRoot, { recursive: true, force: true });
  }
});
