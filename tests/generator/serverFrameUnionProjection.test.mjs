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
  const cppHeader = readGenerated(files, (path) => path.endsWith('Server.hpp'), 'Server C++ SDK header');
  const tsFrame = readGenerated(files, (path) => /NetworkServerFrame\.ts$/u.test(path), 'NetworkServerFrame TypeScript owner');
  const manifestPath = findGenerated(files, (path) => path.endsWith('Server.sources.json'), 'Server C++ SDK source manifest');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.format, 'ofsl.cpp-sdk-sources.v1');
  assert.equal(manifest.module, 'network_server');
  assert.equal(manifest.surface, 'Server');
  assert.ok(manifest.sources.length > 1, 'Server 必须拆为 entry + implementation parts');
  assert.ok(manifest.privateSupport.length > 1, 'canonical support 必须由 umbrella + fragments 组成');
  assert.equal(new Set([...manifest.sources, ...manifest.privateSupport]).size,
    manifest.sources.length + manifest.privateSupport.length, 'manifest 不得重复列出 part');
  const manifestDirectory = resolve(manifestPath, '..');
  for (const relativePath of [...manifest.sources, ...manifest.privateSupport, 'Server.sources.json']) {
    assert.match(relativePath, /^[A-Za-z0-9_.-]+$/u, `manifest 路径必须是同目录 canonical 文件名：${relativePath}`);
    const absolutePath = resolve(manifestDirectory, relativePath);
    assert.equal(existsSync(absolutePath), true, `manifest part 缺失：${relativePath}`);
    assert.ok(readFileSync(absolutePath).byteLength < 40_000, `${relativePath} 必须严格小于40K`);
  }
  const sourceNames = readdirSync(manifestDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^Server(?:\.part-\d{3})?\.cpp$/u.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(sourceNames, [...manifest.sources].sort(), '目录 source parts 必须与 manifest exact-set 一致');
  const supportNames = readdirSync(manifestDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^Server\.support(?:\.part-\d{3}\.inc|\.hpp)$/u.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(supportNames, [...manifest.privateSupport].sort(), '目录 private support 必须与 manifest exact-set 一致');
  const umbrella = readFileSync(resolve(manifestDirectory, 'Server.support.hpp'), 'utf8');
  const supportText = [umbrella, ...manifest.privateSupport
    .filter((name) => name.endsWith('.inc'))
    .map((name) => readFileSync(resolve(manifestDirectory, name), 'utf8'))]
    .join('\n');
  for (const name of manifest.privateSupport.filter((entry) => entry.endsWith('.inc'))) {
    assert.match(umbrella, new RegExp(`#include "${name.replaceAll('.', '\\.') }"`, 'u'));
  }
  const implementationText = manifest.sources.slice(1)
    .map((name) => readFileSync(resolve(manifestDirectory, name), 'utf8'))
    .join('\n');
  const generatedCppSdk = manifest.sources
    .map((name) => readFileSync(resolve(manifestDirectory, name), 'utf8'))
    .join('\n');
  assert.match(implementationText, /#include "Server\.support\.hpp"/u);
  assert.doesNotMatch(implementationText, /CanonicalJsonTypeDescriptor/u, 'owner parts 不得复制完整 canonical codec');
  const generatedCore = files
    .filter((path) => /dist[\\/]cpp[\\/]network_server[\\/].*\.cpp$/u.test(path))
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

  assert.match(cppHeader, /struct NetworkServerFrameTcp\s*\{[\s\S]*std::vector<std::uint8_t> data;[\s\S]*bool end;/s);
  assert.match(cppHeader, /struct NetworkServerFrameWebsocket\s*\{[\s\S]*::openfsn::network_capability::NetworkMessage message;/s);
  assert.match(cppHeader, /using NetworkServerFrame = std::variant<NetworkServerFrameTcp, NetworkServerFrameHttpRequest, NetworkServerFrameHttpResponse, NetworkServerFrameWebsocket>;/);
  assert.match(`${generatedCppSdk}\n${supportText}`, /encodeNetworkServerFrameWire\([\s\S]*decodeNetworkServerFrameWire\(/s);
  assert.match(supportText, /ofslNetworkServerFrameWireCase0RootDescriptor\([\s\S]*\{"kind", &CanonicalTraits<std::string>::descriptor\(\)\}/s,
    'Server frame discriminator 必须使用 canonical string tag');
  assert.match(supportText, /encodeCanonicalJsonValue\(CanonicalJsonValue::object\(\{\{"end",[\s\S]*\{"kind", CanonicalJsonValue::string\("tcp"\)\}/s,
    'Server frame encoder 必须发出 kind=tcp');
  assert.match(supportText, /canonicalJsonMember\(metadata, "kind"\)\.stringValue == "tcp"/s,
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
