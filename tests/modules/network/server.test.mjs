#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { runNetworkNative } from './native-cmake.mjs';
const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const dslPath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_server', 'network_server.ofsl.ts');
const coreHeaderPath = resolve(repoRoot, 'cpp', 'core', 'network_server', 'network_server_core.h');
const coreSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_server', 'network_server_core.cpp');
const palHeaderPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_server_provider.hpp');
const unifiedServerInternalPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_internal.hpp');
const unifiedServerProviderPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_provider.cpp');
const unifiedServerSessionPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_session.cpp');
const unifiedServerTransportPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_transport.cpp');
const unifiedServerHttp1WsPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_http1_ws.cpp');
const unifiedServerH2Path = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_h2.cpp');
const unifiedServerH3Path = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_h3.cpp');
const providerSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_provider.cpp');
const contextSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp');
const moduleCmakePath = resolve(repoRoot, 'cmake', 'ofsl-module.cmake');
const networkNativeTargetsCmakePath = resolve(repoRoot, 'cmake', 'ofsl-network-native-targets.cmake');
const nativeModuleCmakePath = resolve(repoRoot, 'cmake', 'ofsl-native-module.cmake');
const nativePlanCmakePath = resolve(repoRoot, 'cmake', 'ofsl-native-plan.cmake');
const rootCmakePath = resolve(repoRoot, 'CMakeLists.txt');
const tlsFixtureRoot = resolve(repoRoot, 'tests', 'network_tls', 'fixtures');
const tlsCertificatePath = resolve(tlsFixtureRoot, 'localhost.test-only.cert.fixture');
const tlsPrivateKeyPath = resolve(tlsFixtureRoot, 'localhost.test-only.key.der.fixture');
const mismatchedTLSPrivateKeyPath = resolve(tlsFixtureRoot, 'mismatched.test-only.key.der.fixture');
const tlsTrustBundlePath = resolve(tlsFixtureRoot, 'ofsl-test-ca.cert.fixture');
const expiredTLSCertificatePath = resolve(tlsFixtureRoot, 'localhost.expired.test-only.cert.fixture');

function readModuleCmake() {
  return [
    readFileSync(moduleCmakePath, 'utf8'),
    readFileSync(networkNativeTargetsCmakePath, 'utf8'),
    readFileSync(nativeModuleCmakePath, 'utf8'),
  ].join('\n');
}

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function findVsVars64() {
  const programFilesX86 = process.env.ProgramFilesX86 ?? process.env['ProgramFiles(x86)'];
  const candidates = [
    programFilesX86 && join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
  ].filter(Boolean);
  for (const vswhere of candidates) {
    if (!existsSync(vswhere)) continue;
    const result = spawnSync(vswhere, [
      '-latest', '-products', '*', '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath',
    ], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) continue;
    const installationPath = (result.stdout ?? '').trim().split(/\r?\n/).find(Boolean);
    if (!installationPath) continue;
    const vcvars = join(installationPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    if (existsSync(vcvars)) return vcvars;
  }
  return null;
}

test('network_server DSL 冻结 listener/session API、四分支 frame union 与 lifecycle-only destroy', () => {
  assert.ok(existsSync(dslPath), `缺少 network_server DSL：${dslPath}`);
  const source = readFileSync(dslPath, 'utf8');
  assert.match(source, /export default abstract class NetworkServer\b/);
  for (const fragment of [
    '@ofsl.public_owner network_server.Server',
    '@ofsl.public_subject server',
    '@ofsl.public_verb listen',
    '@ofsl.c_symbol ofsn_server_listen',
    '@ofsl.requires network.server.listen',
    '@ofsl.public_subject listener',
    '@ofsl.public_verb accept',
    '@ofsl.c_symbol ofsn_server_listener_accept',
    '@ofsl.c_symbol ofsn_server_listener_info',
    '@ofsl.c_symbol ofsn_server_listener_destroy',
    '@ofsl.public_subject session',
    '@ofsl.c_symbol ofsn_server_session_read',
    '@ofsl.c_symbol ofsn_server_session_write',
    '@ofsl.c_symbol ofsn_server_session_info',
    '@ofsl.c_symbol ofsn_server_session_close',
    '@ofsl.c_symbol ofsn_server_session_destroy',
    '@ofsl.lifecycle create=listen destroy=listenerDispose',
    '@ofsl.lifecycle create=accept destroy=sessionDispose',
  ]) assert.ok(source.includes(fragment), `Server DSL 缺少 ${fragment}`);
  assert.match(source, /@ofsl\.kind union[\s\S]*export type NetworkServerFrame\s*=[\s\S]*kind:\s*'tcp'[\s\S]*kind:\s*'http_request'[\s\S]*kind:\s*'http_response'[\s\S]*kind:\s*'websocket'/);
  assert.match(source, /export type NetworkMessageWire\s*=[\s\S]*kind:\s*'text'[\s\S]*kind:\s*'binary'/);
  assert.doesNotMatch(source, /^\s*import\s/m, '物理 DSL 不得跨 unit import');
  assert.doesNotMatch(source, /Base64|base64/, 'Server raw payload 不得进入 Base64/JSON 替代通道');
  assert.doesNotMatch(source, /@ofsl\.public_owner network_server\.(IPEndpoint|NetworkHeaders|NetworkMessage|NetworkBytes|NetworkOperationOptions|NetworkProviderIdentity)\b/,
    'Server unit 不得重复公开 capability-owned 类型');
  const lifecycleComment = (symbol) => {
    const symbolOffset = source.indexOf(symbol);
    const start = source.lastIndexOf('/**', symbolOffset);
    const end = source.indexOf('*/', symbolOffset);
    return source.slice(start, end + 2);
  };
  const listenerDestroy = lifecycleComment('@ofsl.c_symbol ofsn_server_listener_destroy');
  const sessionDestroy = lifecycleComment('@ofsl.c_symbol ofsn_server_session_destroy');
  assert.doesNotMatch(listenerDestroy, /@ofsl\.public_(subject|verb)/);
  assert.doesNotMatch(sessionDestroy, /@ofsl\.public_(subject|verb)/);
});

test('network_server DSL 可由 V2 Compiler 处理双 resource、union 与 async 元数据', () => {
  const outputDir = resolve(repoRoot, 'temp', 'network-v2', 'server-compile');
  mkdirSync(outputDir, { recursive: true });
  const result = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
    dslPath, '--profile', 'v2', '--out-dir', outputDir,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, outputOf(result));
  const idl = JSON.parse(readFileSync(resolve(outputDir, 'ofsl', 'idl', 'network_server', 'network_server.json'), 'utf8'));
  const service = idl.services.NetworkServer;
  assert.deepEqual(Object.keys(service.functions).sort(), [
    'accept', 'close', 'drain', 'listen', 'listenerDispose', 'listenerInfo',
    'nextRequest', 'read', 'respond', 'sendSseEvent', 'serveStaticProfile',
    'sessionDispose', 'sessionInfo', 'write',
  ]);
  for (const name of [
    'listen', 'accept', 'drain', 'read', 'write', 'close',
    'nextRequest', 'respond', 'serveStaticProfile', 'sendSseEvent',
  ]) {
    assert.equal(service.functions[name].attributes.async, true);
  }
  assert.equal(service.functions.drain.publicOwner, 'network_server.NetworkListener');
  assert.deepEqual(service.functions.drain.attributes.requires, { all: ['network.server.close'] });
  assert.equal(service.functions.listenerInfo.attributes.async, false);
  assert.equal(service.functions.sessionInfo.attributes.async, false);
  assert.deepEqual(service.functions.listen.attributes.requires, { all: ['network.server.listen'] });
  assert.deepEqual(service.functions.accept.attributes.requires, { all: ['network.server.accept'] });
  assert.deepEqual(service.functions.read.attributes.requires, { all: ['network.server.read'] });
  assert.deepEqual(service.functions.write.attributes.requires, { all: ['network.server.write'] });
  assert.deepEqual(service.functions.close.attributes.requires, { all: ['network.server.close'] });

  const requestRows = [
    ['nextRequest', 'request', 'read', 'ofsn_server_request_read', 'network.server.read', 'gateway'],
    ['respond', 'request', 'write', 'ofsn_server_request_write', 'network.server.write', 'gateway'],
    ['serveStaticProfile', 'static_profile', 'write', 'ofsn_server_static_profile_write', 'network.server.write', 'unsupported'],
    ['sendSseEvent', 'sse_event', 'write', 'ofsn_server_sse_event_write', 'network.server.write', 'gateway'],
  ];
  for (const [name, subject, verb, cSymbol, permission, webSupport] of requestRows) {
    const row = service.functions[name];
    assert.equal(row.publicOwner, 'network_server.NetworkListener');
    assert.equal(row.publicSubject, subject);
    assert.equal(row.publicVerb, verb);
    assert.equal(row.cSymbol, cSymbol);
    assert.deepEqual(row.attributes.requires, { all: [permission] });
    assert.equal(row.attributes.targetSupport.web, webSupport);
    assert.match(row.attributes.targetSupport.webReason, /浏览器端/u);
  }
  const staticRequestFields = idl.types.NetworkStaticProfileRequest.fields.map(({ name }) => name).sort();
  assert.deepEqual(staticRequestFields, ['profileId', 'rangeHeader', 'requestId', 'requestPath']);
  assert.deepEqual(idl.types.NetworkSSEEvent.fields.map(({ name }) => name), [
    'requestId', 'event', 'id', 'data', 'retryMs', 'end',
  ]);
});

test('统一单事件循环服务端生命周期与排空门禁保持完整并发销毁与资源回收', () => {
  const listenerImpl = readFileSync(unifiedServerProviderPath, 'utf8');
  const sessionImpl = readFileSync(unifiedServerSessionPath, 'utf8');
  assert.match(listenerImpl, /UnifiedListenerState::drainAndStop[\s\S]*draining\.store\(true\)[\s\S]*drainIdleH2ConnectionsOnLoop[\s\S]*drainIdleH3ConnectionsOnLoop[\s\S]*stopAllNow\(\)/);
  assert.match(listenerImpl, /UnifiedListenerState::stopAllNow[\s\S]*pendingLoopHandles == 0U && pendingHookWorkers == 0U/);
  assert.match(sessionImpl, /NetworkServerProviderSession::dispose[\s\S]*shutdownH2OrH3StreamOnLoop[\s\S]*closeSessionTransportOnLoop[\s\S]*releaseCapacity/);
});

test('network_server Native bridge 以统一单事件循环闭合 TCP/UDS/TLS/HTTP1/HTTP2/HTTP3/WebSocket', () => {
  const unifiedServerWsFramesPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_ws_frames.inc');
  const unifiedServerH3HandshakePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_unified_server_h3_handshake.inc');
  const unifiedPaths = [
    coreHeaderPath, coreSourcePath, palHeaderPath,
    unifiedServerInternalPath, unifiedServerProviderPath, unifiedServerSessionPath,
    unifiedServerTransportPath, unifiedServerHttp1WsPath, unifiedServerWsFramesPath,
    unifiedServerH2Path, unifiedServerH3Path, unifiedServerH3HandshakePath,
  ];
  for (const path of unifiedPaths) {
    assert.ok(existsSync(path), `缺少 Server lane 文件：${path}`);
    assert.ok(statSync(path).size <= 40_960, `Server lane 源文件超过 40K 限制：${path}`);
  }
  const coreHeader = readFileSync(coreHeaderPath, 'utf8');
  const coreSource = readFileSync(coreSourcePath, 'utf8');
  const internalHeader = readFileSync(unifiedServerInternalPath, 'utf8');
  const providerImpl = readFileSync(unifiedServerProviderPath, 'utf8');
  const sessionImpl = readFileSync(unifiedServerSessionPath, 'utf8');
  const transportImpl = readFileSync(unifiedServerTransportPath, 'utf8');
  const http1WsImpl = readFileSync(unifiedServerHttp1WsPath, 'utf8');
  const wsFramesImpl = readFileSync(unifiedServerWsFramesPath, 'utf8');
  const h2Impl = readFileSync(unifiedServerH2Path, 'utf8');
  const h3Impl = readFileSync(unifiedServerH3Path, 'utf8');
  const h3HandshakeImpl = readFileSync(unifiedServerH3HandshakePath, 'utf8');
  const moduleCmake = readModuleCmake();
  const nativePlanCmake = readFileSync(nativePlanCmakePath, 'utf8');
  const rootCmake = readFileSync(rootCmakePath, 'utf8');

  assert.match(coreHeader, /class ServerCore final/);
  assert.match(coreHeader, /class NetworkListenerCore final/);
  assert.match(coreHeader, /class NetworkSessionCore final/);
  assert.match(coreHeader, /std::variant<NetworkTCPFrameWire,[\s\S]*NetworkHTTPRequestFrameWire,[\s\S]*NetworkHTTPResponseFrameWire,[\s\S]*NetworkWebSocketFrameWire>/);
  assert.doesNotMatch(coreHeader, /network_(capability|http|websocket)_core/, 'Server Core 不得 include 其他 contract unit Core');
  assert.doesNotMatch(coreSource, /WSAStartup|WSAGetLastError|sockaddr_in|\bSOCKET\b|closesocket|\brecv\(|\bsend\(/, '宿主 socket I/O 只能位于 Server PAL adapter');

  assert.doesNotMatch(rootCmake, /third_party\/mbedtls/u, '根 CMake 不得保留 mbedTLS');
  assert.doesNotMatch(moduleCmake, /ofsl_network_civetweb|civetweb_SOURCE_DIR|\bUSE_MBEDTLS\b|CURL_USE_MBEDTLS\s+ON/u,
    '活动 CMake 不得保留 CivetWeb 或 mbedTLS');
  for (const fileName of [
    'network_unified_server_provider.cpp',
    'network_unified_server_session.cpp',
    'network_unified_server_transport.cpp',
    'network_unified_server_http1_ws.cpp',
    'network_unified_server_h2.cpp',
    'network_unified_server_h3.cpp',
  ]) {
    assert.match(moduleCmake, new RegExp(`network\\/${fileName.replace('.', '\\.')}`),
      `ofsl_collect_network_native_runtime_sources 必须注册 ${fileName}`);
  }
  assert.match(moduleCmake,
    /ofsl_collect_network_native_runtime_sources\(_runtime_sources\)[\s\S]*?add_library\(ofsl_network_native_runtime SHARED \$\{_runtime_sources\}\)/,
    '共享 Native Network runtime 必须实际编译受管 bridge 源集合');
  assert.match(moduleCmake,
    /ofsl_network_libuv[\s\S]*ofsl_network_libcurl[\s\S]*ofsl_network_llhttp[\s\S]*ofsl_network_nghttp2[\s\S]*ofsl_network_ngtcp2[\s\S]*ofsl_network_nghttp3[\s\S]*ofsl_network_awslc/,
    'ofsl_network_native_runtime 必须完整链接 libuv/AWS-LC/llhttp/nghttp2/ngtcp2/nghttp3');
  assert.match(nativePlanCmake,
    /function\(ofsl_add_native_library_group id\)[\s\S]*?ofsl_collect_module_platform_libraries\(\$\{_unit\} _platform\)/,
    'Native 库计划必须向 static target 公开传递包含统一 runtime 的 provider 依赖');

  assert.match(internalHeader, /struct UnifiedListenerState final/);
  assert.match(internalHeader, /struct UnifiedSessionState final/);
  assert.match(internalHeader, /kMaxConcurrentSseStreams = 256U/);
  assert.match(internalHeader, /kMaximumSseEventBytes = 1024U \* 1024U/);
  assert.match(providerImpl, /#include <openssl\/rand\.h>/);
  assert.match(internalHeader, /#include <uv\.h>/);
  assert.match(internalHeader, /#include <llhttp\.h>/);
  assert.match(internalHeader, /#include <nghttp2\/nghttp2\.h>/);
  assert.match(internalHeader, /#include <ngtcp2\/ngtcp2\.h>/);
  assert.match(internalHeader, /#include <nghttp3\/nghttp3\.h>/);
  assert.match(providerImpl, /uv_pipe_bind2\([\s\S]*uv_tcp_bind\([\s\S]*uv_udp_bind\(/,
    '统一监听层必须在同一 uv_loop_t 上支持 UDS、TCP 与 UDP QUIC');
  assert.match(providerImpl, /ngtcp2_crypto_boringssl_configure_server_context[\s\S]*SSL_CTX_set_alpn_select_cb[\s\S]*certMat\.clear\(\);[\s\S]*keyMat\.clear\(\);[\s\S]*clientTrustMat\.clear\(\);/,
    'Server TLS/mTLS/QUIC 必须使用 AWS-LC 纯内存材料并配对擦除');
  assert.match(providerImpl, /endpoint\.address\.find\('%'\) != std::string::npos[\s\S]*OFSN_ERR_INVALID_ARG/,
    '内嵌 IPv6 zone 必须拒绝，防止与 endpoint.scopeId 形成两个真源');
  assert.match(providerImpl, /ipv6\.sin6_scope_id = endpoint\.scopeId\.value_or\(0U\);/,
    'libuv IPv6 bind 必须使用 endpoint.scopeId');
  assert.match(transportImpl, /driveTlsSessionOnLoop[\s\S]*alpn == "h2"[\s\S]*startHttp2SessionOnLoop/);
  assert.match(http1WsImpl, /llhttp_init\(&session->parser/);
  assert.match(`${http1WsImpl}\n${wsFramesImpl}`, /computeWebSocketAccept[\s\S]*computeRfc6455AcceptDigest[\s\S]*EVP_EncodeBlock\(/);
  assert.match(http1WsImpl, /Content-Type: text\/event-stream\\r\\n/);
  assert.match(http1WsImpl, /Cache-Control: no-cache\\r\\n/);
  assert.match(http1WsImpl, /buildCorsHeadersText/);
  assert.match(h2Impl, /nghttp2_session_server_new[\s\S]*nghttp2_submit_goaway/);
  assert.match(h3Impl, /nghttp3_conn_server_new/);
  assert.match(`${h3Impl}\n${h3HandshakeImpl}`, /ngtcp2_conn_server_new/);
  assert.match(sessionImpl, /auto& front = session->tcpRxChunks\.front\(\);/);
  const listenIncPath = resolve(repoRoot, 'cpp', 'core', 'network_server', 'network_server_listen.inc');
  const listenInc = existsSync(listenIncPath) ? readFileSync(listenIncPath, 'utf8') : '';
  const fullCore = `${coreSource}\n${listenInc}`;
  assert.match(coreSource, /makeNetworkOperationDeadline\(/, 'Server Core 公开 accept/read/write 必须共享 absolute deadline');
  assert.match(coreSource, /remainingNetworkOperationTimeoutMs\(/, 'Server Core 分段协议解析必须消费同一 absolute deadline');
  assert.doesNotMatch(fullCore, /options\.tls\.mode == ServerTLSModeWire::Terminate[\s\S]{0,180}OFSN_ERR_NOT_SUPPORTED/,
    'RFC-0022 已批准后不得继续把 TLS terminate 固定映射为 NOT_SUPPORTED');
  assert.match(fullCore, /ServerProviderTLSOptions[\s\S]*certificateRef[\s\S]*privateKeyRef/,
    'Server Core 必须把 secret-ref 以受管 TLS options 传给 PAL');
  const requestsIncPath = resolve(repoRoot, 'cpp', 'core', 'network_server', 'network_server_requests.inc');
  const requestsInc = readFileSync(requestsIncPath, 'utf8');
  assert.match(requestsInc, /releaseKeepAlive\(\)/, 'respond 完成后必须保留 Keep-Alive 连接');
  assert.match(requestsInc, /inferStaticContentType\(/, '静态托管必须推断 Content-Type');
  assert.match(requestsInc, /kMaxStaticResponseBytes = 16U \* 1024U \* 1024U/, '静态托管必须强制 16 MiB 硬预算');
  assert.ok(statSync(requestsIncPath).size <= 40_960, 'network_server_requests.inc 必须 <= 40960 字节');
  const browserServerPath = resolve(repoRoot, 'packages', 'ofsl-runtime', 'src', 'browser-network-server.ts');
  const browserServer = readFileSync(browserServerPath, 'utf8');
  assert.match(browserServer, /ofsn_server_request_read/);
  assert.match(browserServer, /ofsn_server_request_write/);
  assert.match(browserServer, /ofsn_server_sse_event_write/);
  assert.match(browserServer, /ofsn_server_static_profile_write/);
  assert.ok(statSync(browserServerPath).size <= 40_960, 'browser-network-server.ts 必须 <= 40960 字节');

  const result = runNetworkNative(
    'network_server',
    [tlsCertificatePath, tlsPrivateKeyPath, mismatchedTLSPrivateKeyPath, tlsTrustBundlePath, expiredTLSCertificatePath],
    { runTimeout: 120_000 });
  assert.equal(result.build.status, 0, `CMake Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'CMake Native 未产生 cpp_test 运行结果');
  assert.equal(
    result.run.status,
    0,
    `CMake harness 运行失败 (signal=${result.run.signal ?? 'none'}):\n${outputOf(result.run)}`,
  );
  assert.match(result.run.stdout ?? '', /NETWORK_SERVER_NATIVE_HARNESS_GREEN/, 'Server harness 未报告支持平台 GREEN');
  assert.match(result.run.stdout ?? '', /CONTEXT_LEASE_INVALIDATION_GREEN/, 'Context 租约销毁回归未执行');
  assert.match(result.run.stdout ?? '', /SERVER_SSE_256_CONCURRENCY_AND_LIMIT_GREEN/, '256 并发 SSE 与限流回归未通过');
  assert.match(result.run.stdout ?? '', /SERVER_REQUEST_QUEUE_KEEP_ALIVE_GREEN/, 'nextRequest/respond Keep-Alive 回归未通过');
  assert.match(result.run.stdout ?? '', /SERVER_NEXT_REQUEST_ERROR_ZEROES_LENGTHS_GREEN/, 'nextRequest 错误清零回归未通过');
  assert.match(result.run.stdout ?? '', /SERVER_STATIC_HOST_PROFILE_AND_MIME_GREEN/, '静态托管宿主根目录与 MIME 回归未通过');
  assert.match(result.run.stdout ?? '', /SERVER_SSE_CUSTOM_HEADERS_GREEN/, 'SSE 自定义头合并与保护回归未通过');
  assert.match(result.run.stdout ?? '', process.platform === 'win32'
    ? /PUBLIC_CONTEXT_PROVIDER_OWNER_GREEN/
    : /PUBLIC_CONTEXT_PROVIDER_OWNER_WINDOWS_ONLY_SKIP/, '公开 DLL Context 归属回归未报告执行结果');
});
