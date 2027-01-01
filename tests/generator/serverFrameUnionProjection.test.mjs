import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const outputRoot = resolve(repoRoot, 'temp', 'network-v2', 'server-frame-union-projection');
const compileRoot = resolve(outputRoot, 'compile');
const generateRoot = resolve(outputRoot, 'generate');
const dslPath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_server', 'network_server.ofsl.ts');
const cApiAnchorPath = resolve(repoRoot, 'cpp', 'core', 'network_server', 'network_server_c_api_anchor.cpp');

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function listFiles(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name));
}

function readGenerated(files, predicate, label) {
  const path = findGenerated(files, predicate, label);
  return readFileSync(path, 'utf8');
}

function findGenerated(files, predicate, label) {
  const path = files.find(predicate);
  assert.ok(path, `缺少生成的 ${label}`);
  return path;
}

test('Server frame union 保持多字段/nested union，并投影 metadata + raw payload C ABI', { timeout: 60_000 }, () => {
  const compile = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
    dslPath,
    '--profile', 'v2',
    '--out-dir', compileRoot,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(compile.status, 0, outputOf(compile));

  const idlPath = resolve(compileRoot, 'ofsl', 'idl', 'network_server', 'network_server.json');
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  assert.deepEqual(idl.types.NetworkServerFrame.variants[0], {
    tag: 'tcp',
    fields: [
      { name: 'data', type: { type: 'NetworkBytesWire' } },
      { name: 'end', type: { type: 'bool' } },
    ],
  });
  assert.deepEqual(idl.types.NetworkServerFrame.variants[3], {
    tag: 'websocket',
    fields: [{ name: 'message', type: { type: 'NetworkMessageWire' } }],
  });

  const generate = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'generator', 'generate-from-idl.mjs'),
    idlPath,
    '--module', 'network_server',
    '--out-dir', generateRoot,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(generate.status, 0, outputOf(generate));

  const files = listFiles(generateRoot);
  const cHeader = readGenerated(files, (path) => path.endsWith('ofsn_network_server.h'), 'Server C ABI header');
  const cppHeaderPath = findGenerated(files, (path) => path.endsWith('Server.hpp'), 'Server C++ SDK header');
  const cppHeader = readFileSync(cppHeaderPath, 'utf8');
  const tsFrame = readGenerated(files, (path) => /NetworkServerFrame\.ts$/u.test(path), 'NetworkServerFrame TypeScript owner');
  const cppSdkDirectory = resolve(cppHeaderPath, '..');
  const cppSdkFiles = listFiles(cppSdkDirectory);
  assert.equal(cppSdkFiles.some((path) => path.endsWith('.sources.json')), false,
    'v3 Header-Only C++ SDK 不得再产出 .sources.json');
  assert.equal(cppSdkFiles.some((path) => /\.support(?:\.hpp|\.part-\d+\.inc)$/u.test(path)), false,
    'v3 Header-Only C++ SDK 不得再产出 .support.hpp/.inc');
  assert.equal(cppSdkFiles.some((path) => /Server(?:\.part-\d{3})?\.cpp$/u.test(path)), false,
    'v3 Header-Only C++ SDK 不得再产出 Server.cpp 或 Server.part-*.cpp');
  const ownerHeaderAndInlFiles = cppSdkFiles.filter((path) => /[\\/]owners[\\/].*\.(?:hpp|inl)$/u.test(path));
  assert.ok(ownerHeaderAndInlFiles.length > 0, 'Server 必须产出 owners 下的 .hpp/.inl 头分片');
  for (const filePath of [cppHeaderPath, ...ownerHeaderAndInlFiles]) {
    assert.ok(readFileSync(filePath).byteLength < 40_000, `${filePath} 必须严格小于40K`);
  }
  const generatedCppSdk = [cppHeader, ...ownerHeaderAndInlFiles.map((path) => readFileSync(path, 'utf8'))].join('\n');
  assert.doesNotMatch(generatedCppSdk, /\b(?:OFSLError|std::vector|std::string|std::variant)\b|ofstd_canonical_json\.h/u,
    'v3 Header-Only C++ SDK 不得暴露 STL 容器、OFSLError 或 Core canonical JSON 头');
  const generatedCore = files
    .filter((path) => /(?:dist|gen)[\\/]cpp[\\/]network_server[\\/].*\.cpp$/u.test(path))
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n');
  const cApiAnchor = readFileSync(cApiAnchorPath, 'utf8');

  assert.match(cHeader, /ofsn_server_session_write\([\s\S]*frame_info_json[\s\S]*frame_info_json_len[\s\S]*const uint8_t\* payload[\s\S]*payload_len[\s\S]*out_operation/s);
  assert.match(cHeader, /ofsn_server_session_read_operation_take_frame_info_json\(/);
  assert.match(cHeader, /ofsn_server_session_read_operation_take_payload_bytes\(/);
  assert.doesNotMatch(cHeader, /base64/i);
  assert.match(cHeader, /ofsn_network_server_network_message_wire[\s\S]*kind;[\s\S]*const uint8_t\* payload;[\s\S]*uint64_t payload_len;/s);

  assert.match(tsFrame, /kind: 'tcp';[\s\S]*data: Uint8Array;[\s\S]*end: boolean;/s);
  assert.match(tsFrame, /kind: 'http_request';[\s\S]*requestId: string;[\s\S]*headers: NetworkHeaders;[\s\S]*data: Uint8Array;/s);
  assert.match(tsFrame, /kind: 'websocket';[\s\S]*message: NetworkMessage;/s);
  assert.doesNotMatch(tsFrame, /Base64|base64/);
  assert.doesNotMatch(tsFrame, /CanonicalJson\(\{[^\n}]*(?:data|text):/u, 'metadata JSON 不得重复携带 raw payload');

  assert.match(generatedCppSdk, /struct NetworkServerFrameTcp\s*\{[\s\S]*::openfsn::Bytes data\{\};[\s\S]*bool end\{\};/s);
  assert.match(generatedCppSdk, /struct NetworkServerFrameWebsocket\s*\{[\s\S]*::openfsn::network_capability::NetworkMessage message\{\};/s);
  assert.match(generatedCppSdk, /using NetworkServerFrame = ::openfsn::Variant<NetworkServerFrameTcp, NetworkServerFrameHttpRequest, NetworkServerFrameHttpResponse, NetworkServerFrameWebsocket>;/);
  assert.match(generatedCppSdk, /encodeNetworkServerFrameWire\([\s\S]*decodeNetworkServerFrameWire\(/s);
  assert.match(generatedCppSdk, /writeObjectKey\("kind"/,
    'Server frame discriminator 必须使用 canonical string tag');
  assert.match(generatedCppSdk, /writeString\("tcp"\)/,
    'Server frame encoder 必须发出 kind=tcp');
  assert.match(generatedCppSdk, /ofsl_match_tag_\(ofsl_root_, kTag\d+_\d+, 1U, "tcp"\)/,
    'Server frame decoder 必须读取 string kind=tcp');
  for (const descriptor of ['kFrameTcp', 'kFrameHttpRequest', 'kFrameHttpResponse']) {
    assert.match(cApiAnchor, new RegExp(`encodeCanonicalJsonValue\\([\\s\\S]*, ${descriptor}\\)`),
      `C ABI frame encoder 必须使用 ${descriptor} 精确 descriptor`);
  }
  assert.match(cApiAnchor, /kFrameWebSocketText : kFrameWebSocketBinary/s,
    'C ABI frame encoder 必须使用 WebSocket text/binary 精确 descriptor');
  assert.match(cApiAnchor, /decodeFrameMetadata\([\s\S]*kFrameDiscriminator[\s\S]*kFrameHttpRequest/s,
    'C ABI frame decoder 必须先 dispatch discriminator 再使用完整 HTTP request descriptor');
  assert.match(cApiAnchor, /decodeFrameMetadata\([\s\S]*kFrameWebSocketText[\s\S]*kFrameWebSocketBinary/s,
    'C ABI frame decoder 必须区分 WebSocket text/binary 完整 descriptor');
  assert.match(cApiAnchor, /kFrameWebSocketDiscriminator[\s\S]*\{"message", &kMessage\}/s,
    'C ABI WebSocket dispatch 必须以专用 descriptor 解析 nested message.kind');
  assert.match(cApiAnchor, /kFrameDiscriminatorFields\[\][\s\S]*\{"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor\}/s,
    'C ABI root discriminator 必须与 Generator 的 canonical string tag 对齐');
  assert.match(cApiAnchor, /kMessageFields\[\][\s\S]*\{"kind", &ofsl::ofstd::kCanonicalJsonStringDescriptor\}/s,
    'C ABI nested message discriminator 必须与 Generator 的 canonical string tag 对齐');
  assert.match(cApiAnchor, /decodeCanonicalJsonValue\(value, kFrameWebSocketDiscriminator\)[\s\S]*canonicalJsonMember\(message, "kind"\)\.stringValue/s,
    'C ABI nested union dispatch 必须读取 typed stringValue，再用完整 descriptor 校验');
  assert.match(cApiAnchor, /CanonicalJsonValue::string\("websocket"\)[\s\S]*CanonicalJsonValue::string\(std::holds_alternative<NetworkTextMessageWire>\(socket\) \? "text" : "binary"\)/s,
    'C ABI read metadata 必须发出 websocket\/text|binary string tag');
  assert.match(cApiAnchor, /requiredUnsigned<std::uint16_t>\(ofsl::ofstd::canonicalJsonMember\(value, "status"\)\)/s,
    'HTTP response status 必须拒绝 uint16 溢出，禁止静默窄化');
  assert.match(cApiAnchor, /\{"status", &ofsl::ofstd::kCanonicalJsonUInt32Descriptor\}/s,
    'HTTP response status descriptor 必须拒绝非 unsigned integer 的 malformed metadata');
  assert.match(cApiAnchor, /decodeCloseReason\([\s\S]*kOptionalString/s,
    'C ABI close reason 必须按 optional<string> canonical JSON 解码');
  assert.match(cApiAnchor, /session->value->close\(auth, closeCode\(code, codeLength\), decodeCloseReason\(reason, reasonLength\)\)/s,
    'C ABI close 必须传递解码后的 optional reason，而不是 canonical JSON 原始字节');
  assert.equal((generatedCore.match(/operation_status = ofsl::network_server::read\(/gu) ?? []).length, 1, 'read anchor 必须 exactly-once');
  assert.equal((generatedCore.match(/operation_status = ofsl::network_server::write\(/gu) ?? []).length, 1, 'write anchor 必须 exactly-once');

});
