import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..');
const sourcePaths = {
  provider: path.join(root, 'cpp/pal/network/network_provider.cpp'),
  capability: path.join(root, 'cpp/core/network_capability/network_capability_core.cpp'),
  dns: path.join(root, 'cpp/pal/network/network_dns_provider.cpp'),
  tcp: path.join(root, 'cpp/pal/network/network_tcp_provider.cpp'),
  udp: path.join(root, 'cpp/pal/network/network_udp_provider.cpp'),
  server: path.join(root, 'cpp/pal/network/network_unified_server_provider.cpp'),
  serverHttp: path.join(root, 'cpp/pal/network/network_unified_server_http1_ws.cpp'),
  serverSession: path.join(root, 'cpp/pal/network/network_unified_server_session.cpp'),
  serverTransport: path.join(root, 'cpp/pal/network/network_unified_server_transport.cpp'),
  serverH2: path.join(root, 'cpp/pal/network/network_unified_server_h2.cpp'),
  serverH3: path.join(root, 'cpp/pal/network/network_unified_server_h3.cpp'),
  serverH3Handshake: path.join(root, 'cpp/pal/network/network_unified_server_h3_handshake.inc'),
  serverInternal: path.join(root, 'cpp/pal/network/network_unified_server_internal.hpp'),
  serverCore: path.join(root, 'cpp/core/network_server/network_server_core.cpp'),
  legacyServer: path.join(root, 'cpp/pal/network/network_server_provider.cpp'),
  legacyTls: path.join(root, 'cpp/pal/network/network_tls_socket.cpp'),
  legacyHttpSupport: path.join(root, 'cpp/pal/network/network_http_posix_support.hpp'),
  legacyWebSocketHandshake: path.join(root, 'cpp/pal/network/network_websocket_handshake.inc'),
  http: path.join(root, 'cpp/pal/network/network_http_provider.cpp'),
  websocket: path.join(root, 'cpp/pal/network/network_websocket_provider.cpp'),
  bridge: path.join(root, 'cpp/pal/network/libcurl_uv_multi.hpp'),
  standardWeb: path.join(root, 'cpp/pal/network/network_standard_web_provider.cpp'),
  cmake: path.join(root, 'cmake/ofsl-module.cmake'),
  rootCmake: path.join(root, 'CMakeLists.txt'),
};

const legacyHostIOCall = /(?<![A-Za-z0-9_])::(?:socket|connect|accept|recv|send|recvfrom|sendto|poll|select)\s*\(|(?<![A-Za-z0-9_:>._])(?:socket|connect|accept|recv|send|recvfrom|sendto|poll|select|WSAPoll|WinHttp[A-Za-z0-9_]*)\s*\(/m;

function readSource(name) {
  const sourcePath = sourcePaths[name];
  assert.ok(existsSync(sourcePath), `缺少 Native Provider source：${sourcePath}`);
  return readFileSync(sourcePath, 'utf8');
}

function functionBody(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `缺少函数：${signature}`);
  const end = source.indexOf('\nendfunction()', start);
  assert.notEqual(end, -1, `无法定位 CMake 函数结束：${signature}`);
  return source.slice(start, end + '\nendfunction()'.length);
}

function assertNoLegacyHostIO(source, name) {
  assert.doesNotMatch(source, /\bSocketOwner\b/, `${name} 不得保留旧 SocketOwner`);
  assert.doesNotMatch(source, legacyHostIOCall,
    `${name} 不得直接调用系统 socket/poll/select/recv/send/WinHTTP`);
}

test('Standard Web capability diagnostics 选择 Browser provider', () => {
  const provider = readSource('provider');
  const capability = readSource('capability');
  const standardWeb = readSource('standardWeb');
  assert.match(provider, /platform == NetworkPlatform::StandardWeb/,
    'PAL resolver 必须识别 Standard Web platform');
  assert.match(provider, /mode == NetworkProviderMode::Browser[\s\S]*platform == NetworkPlatform::StandardWeb/,
    'Standard Web 下 Browser 必须是可用 provider');
  assert.match(capability, /__EMSCRIPTEN__[\s\S]*NetworkProviderMode::Browser/,
    'WASM capability info 必须请求 Browser provider');
  assert.match(standardWeb, /OFSN_ERR_NOT_SUPPORTED/,
    'Standard Web raw Native Network 调用必须返回全局 NOT_SUPPORTED');
});

test('Native DNS/TCP/UDP/Unified Server 生产 Provider 必须命中 libuv 且不得命中旧 host I/O', () => {
  for (const name of ['dns', 'tcp', 'udp', 'serverInternal', 'server', 'serverSession', 'serverTransport', 'serverHttp', 'serverH2', 'serverH3', 'serverH3Handshake']) {
    const source = readSource(name);
    if (name !== 'serverSession' && name !== 'serverH2' && name !== 'serverHttp' && name !== 'serverH3') {
      assert.match(source, /#include <uv\.h>|\buv_(?:loop|tcp|udp|udp_send|pipe|timer|getaddrinfo|listen|read_start|write)\b/,
        `${name} 必须由 libuv 承载 Native transport`);
    }
    assertNoLegacyHostIO(source, name);
  }
  const combinedH3 = `${readSource('serverH3')}\n${readSource('serverH3Handshake')}`;
  assert.match(combinedH3, /#include <uv\.h>|\buv_(?:loop|tcp|udp|udp_send|pipe|timer|getaddrinfo|listen|read_start|write)\b/,
    'serverH3 与其握手分片必须由 libuv 承载 Native transport');
});

test('Native UDP 允许 libuv sockaddr 适配类型，但不得把类型名误判为旧 host I/O', () => {
  const udp = readSource('udp');
  assert.match(udp, /sockaddr_storage|const sockaddr\* peer/,
    'libuv UDP adapter 必须保留 sockaddr 作为回调与地址转换载体');
  assertNoLegacyHostIO(udp, 'udp');
});

test('旧 syscall 检查只拦截全局调用，避免误报 libuv 与 Provider 成员函数', () => {
  for (const libuvCall of ['uv_udp_send(request, handle)', 'uv_tcp_connect(request, handle)']) {
    assert.doesNotMatch(libuvCall, legacyHostIOCall,
      `${libuvCall} 是 libuv API，不能被误报为旧 host syscall`);
  }
  for (const providerMember of ['NetworkUDPProvider::send(peer, data)', 'NetworkServerProviderListener::accept(timeoutMs, control)']) {
    assert.doesNotMatch(providerMember, legacyHostIOCall,
      `${providerMember} 是 Provider 成员函数，不能被误报为旧 host syscall`);
  }
  for (const legacyCall of ['socket(AF_INET, SOCK_STREAM, 0)', '::send(fd, data, length, 0)', 'WSAPoll(fds, count, timeout)']) {
    assert.match(legacyCall, legacyHostIOCall,
      `${legacyCall} 是必须被 Native Provider 门禁拦截的旧 host syscall`);
  }
});

test('Native HTTP/WebSocket Client 必须经 libcurl multi+libuv，不得回退自实现 wire/TLS/socket', () => {
  const bridge = readSource('bridge');
  const http = readSource('http');
  const websocket = readSource('websocket');
  assert.match(bridge, /curl_multi_socket_action/);
  assert.match(bridge, /CURLMOPT_SOCKETFUNCTION/);
  assert.match(bridge, /CURLMOPT_TIMERFUNCTION/);
  assert.match(bridge, /uv_(?:poll|timer|async|run)/);
  assert.doesNotMatch(bridge, /curl_easy_perform/,
    'libcurl multi bridge 不得回退阻塞 easy_perform');

  assert.match(http, /#include "libcurl_uv_multi\.hpp"/);
  assert.match(bridge, /curl_multi_info_read/);
  assert.match(websocket, /#include "libcurl_uv_multi\.hpp"/);
  assert.match(websocket, /CURLOPT_CONNECT_ONLY, 2L/);
  assert.match(websocket, /CURLINFO_ACTIVESOCKET/);
  assert.match(websocket, /curl_ws_recv[\s\S]*CURLE_AGAIN[\s\S]*waitReadable/);
  assert.match(websocket, /curl_ws_send[\s\S]*CURLE_AGAIN[\s\S]*waitWritable/);
  for (const [name, source] of [['http', http], ['websocket', websocket]]) {
    assertNoLegacyHostIO(source, name);
    assert.doesNotMatch(source,
      /NetworkTLSSocket|performHandshake|computeWebSocketAccept|Sec-WebSocket-Accept|\bsha1\s*\(/,
      `${name} 不得保留旧 HTTP/WebSocket wire 或 TLS 实现`);
  }
});

test('统一单事件循环 Server 使用 llhttp/nghttp2/ngtcp2/nghttp3/AWS-LC + libuv，不得命中旧 host syscall', () => {
  const server = readSource('server');
  const serverHttp = readSource('serverHttp');
  const serverInternal = readSource('serverInternal');
  assert.match(serverInternal, /#include <llhttp\.h>[\s\S]*#include <nghttp2\/nghttp2\.h>[\s\S]*#include <nghttp3\/nghttp3\.h>[\s\S]*#include <ngtcp2\/ngtcp2\.h>[\s\S]*#include <uv\.h>/);
  assert.match(serverHttp, /\bllhttp_(?:init|execute|finish)\b/);
  assert.doesNotMatch(`${server}\n${serverHttp}`,
    /#include "network_(?:tls_socket|http_posix_support)\.hpp"|network_websocket_handshake\.inc|civetweb\.h/,
    '统一单事件循环 Server 不得回退引用旧 TLS/HTTP/WS helper 或 CivetWeb');
  assertNoLegacyHostIO(server, 'server');
  assertNoLegacyHostIO(serverHttp, 'serverHttp');
});

test('legacy server/wire 文件保留时不得登记入 Native/WASM source collector，Core parser 必须由 migration 宏排除', () => {
  const cmake = readSource('cmake');
  const nativeCollector = functionBody(cmake, 'function(ofsl_collect_module_family_sources');
  const wasmCollector = functionBody(cmake, 'function(ofsl_collect_module_wasm_family_sources');
  const legacyArtifacts = [
    'network_server_provider.cpp',
    'network_tls_socket.cpp',
    'network_http_posix_support.hpp',
    'network_websocket_handshake.inc',
  ];
  for (const artifact of legacyArtifacts) {
    assert.doesNotMatch(nativeCollector, new RegExp(escapeRegex(artifact)),
      `Native source collector 不得登记 legacy 实现：${artifact}`);
    assert.doesNotMatch(wasmCollector, new RegExp(escapeRegex(artifact)),
      `WASM source collector 不得登记 legacy 实现：${artifact}`);
  }
  for (const name of ['legacyServer', 'legacyTls', 'legacyHttpSupport', 'legacyWebSocketHandshake']) {
    assert.ok(readSource(name).length > 0, `${name} 如保留必须可与生产 source collector 区分`);
  }
  const serverCore = readSource('serverCore');
  assert.match(serverCore,
    /#if !defined\(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION\)\s*\n\[\[nodiscard\]\] std::array<std::uint8_t, 20> sha1/,
    '旧 Core wire parser 必须仅存在于 migration-off 预处理分支；实际 target source/link receipt 另由构建验证');
});

test('WASM source set 只编入 Standard Web bridge，且不含 Native Provider 或第三方符号', () => {
  const cmake = readSource('cmake');
  const collector = functionBody(cmake, 'function(ofsl_collect_module_wasm_family_sources');
  assert.match(collector, /network_standard_web_provider\.cpp/);
  assert.doesNotMatch(collector,
    /network_(?:dns|tcp|udp|http|websocket|server|civetweb_server)_provider\.cpp|network_tls_socket\.cpp/,
    'WASM source collector 不得编入 Native Provider 或旧 TLS socket source');
  const standardWeb = readSource('standardWeb');
  assert.doesNotMatch(standardWeb, /\buv_[A-Za-z0-9_]*\b|\bCURL[A-Za-z0-9_]*\b|\bmg_[A-Za-z0-9_]*\b/,
    'WASM bridge 不得暴露 libuv/libcurl/CivetWeb 符号');
  const rootCmake = readSource('rootCmake');
  assert.doesNotMatch(rootCmake, /OFSL_ENABLE_THIRD_PARTY_MBEDTLS|\bmbedtls\b/iu,
    '根 CMakeLists.txt 不得再包含已退役的 mbedTLS 开关或引用');
  assert.match(rootCmake, /OFSL_TARGET_WASM[\s\S]*OFSL_ENABLE_NETWORK_NATIVE_PROVIDER_MIGRATION[\s\S]*Native-only/,
    'WASM target 必须拒绝 Native Provider migration');
});

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
