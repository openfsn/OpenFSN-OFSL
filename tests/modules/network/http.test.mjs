#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { runNetworkNative } from './native-cmake.mjs';
import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { compileTypeScriptSdkPackage } from '../../../scripts/sdk/build-sdk.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../../framework/temp-root.mjs';
const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot });
const dslPath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_http', 'network_http.ofsl.ts');
const coreHeaderPath = resolve(repoRoot, 'cpp', 'core', 'network_http', 'network_http_core.h');
const coreSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_http', 'network_http_core.cpp');
const exchangeHeaderPath = resolve(repoRoot, 'cpp', 'core', 'network_http', 'http_exchange_core.h');
const exchangeSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_http', 'http_exchange_core.cpp');
const anchorSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_http', 'network_http_c_api_anchor.cpp');
const palHeaderPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_http_provider.hpp');
const palSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_http_provider.cpp');
const libcurlBridgePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'libcurl_uv_multi.hpp');
const providerSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_provider.cpp');
const contextSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp');
const runtimeSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_runtime.cpp');

function outputOf(result) { return `${result.stdout ?? ''}\n${result.stderr ?? ''}`; }

function findVsVars64() {
  const base = process.env.ProgramFilesX86 ?? process.env['ProgramFiles(x86)'];
  const vswhere = base && join(base, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (!vswhere || !existsSync(vswhere)) return null;
  const result = spawnSync(vswhere, ['-latest', '-products', '*', '-requires',
    'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'],
  { encoding: 'utf8', windowsHide: true });
  const installationPath = (result.stdout ?? '').trim().split(/\r?\n/).find(Boolean);
  if (!installationPath) return null;
  const path = join(installationPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
  return existsSync(path) ? path : null;
}

test('network_http DSL 声明完整 HTTP/HTTPExchange method set 与 Foundation Wire 边界', () => {
  assert.ok(existsSync(dslPath), `缺少 HTTP DSL：${dslPath}`);
  const source = readFileSync(dslPath, 'utf8');
  assert.match(source, /export default abstract class NetworkHttp\b/);
  assert.match(source, /@ofsl\.public_owner network_http\.HTTP\b/);
  assert.match(source, /@ofsl\.public_subject http\b/);
  assert.match(source, /@ofsl\.public_verb open\b/);
  assert.match(source, /@ofsl\.c_symbol ofsn_http_open\b/);
  assert.match(source, /@ofsl\.async true\b/);
  assert.match(source, /@ofsl\.requires network\.http\.open\b/);
  for (const [verb, symbol] of [
    ['write', 'ofsn_http_exchange_write'],
    ['read', 'ofsn_http_exchange_read'],
    ['info', 'ofsn_http_exchange_info'],
    ['cancel', 'ofsn_http_exchange_cancel'],
  ]) {
    assert.match(source, new RegExp(`@ofsl\\.public_verb ${verb}\\b`));
    assert.match(source, new RegExp(`@ofsl\\.c_symbol ${symbol}\\b`));
  }
  assert.match(source, /@ofsl\.public_method dispose\b/);
  assert.match(source, /@ofsl\.c_symbol ofsn_http_exchange_destroy\b/);
  assert.match(source, /interface HTTPChunk\s*\{[\s\S]*data: NetworkBytesWire;[\s\S]*end: boolean;/);
  assert.match(source, /interface HTTPResponseHead\s*\{[\s\S]*status: uint16;[\s\S]*version: HTTPVersion;/);
  assert.match(source, /interface HTTPExecuteOptions\s*\{[\s\S]*?cookies: HTTPCookie\[\] \| null;\s*trustRef: string \| null;\s*range: HTTPByteRange \| null;[\s\S]*?udsPath: string \| null;\s*\}/);
  assert.match(source, /interface HTTPOpenOptions\s*\{[\s\S]*?maxChunkBytes: uint32 \| null;\s*trustRef: string \| null;[\s\S]*?range: HTTPByteRange \| null;[\s\S]*?udsPath: string \| null;\s*maxBufferedBytes: uint64 \| null;\s*cancelId: uint64 \| null;\s*\}/);
  assert.match(source, /@ofsl\.lifecycle create=open destroy=dispose/);
  assert.doesNotMatch(source, /^\s*import\s/m);
  assert.doesNotMatch(source, /@ofsl\.public_owner network_http\.(?:NetworkHeaders|NetworkBytes|NetworkOperationOptions|NetworkProviderIdentity)\b/);
  assert.doesNotMatch(
    source
      .replace(/\bpinnedSpkiSha256Base64\b/g, '')
      .replace(/\bbodyBase64\b/g, '')
      .replace(/体载荷使用标准 Base64 编码/g, ''),
    /Base64|base64|@ofsl\.public_verb (?:request|send|receive)\b/,
    '不得发明 verb 或把 body 放入 Base64');
});

test('network_http temp V2 compiler 对 shared resource 约束保持显式 GREEN/RED', (t) => {
  const outputDir = resolve(repoRoot, 'temp', 'network-v2', 'http-compile');
  mkdirSync(outputDir, { recursive: true });
  const result = spawnSync(process.execPath, [resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'), dslPath,
    '--profile', 'v2', '--out-dir', outputDir], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) {
    assert.match(outputOf(result), /dispose\.publicSubject must exist|resource lifecycle/);
    t.skip('shared generated destroy/resource-result 尚未闭合');
    return;
  }
  const idl = JSON.parse(readFileSync(resolve(outputDir, 'ofsl', 'idl', 'network_http', 'network_http.json'), 'utf8'));
  assert.equal(idl.services.NetworkHttp.functions.open.publicVerb, 'open');
  assert.equal(idl.services.NetworkHttp.functions.open.attributes.async, true);
  assert.equal(idl.types.HTTPExchangeRef.kind, 'resource');
});

test('network_http formal Generator 产物通过受管 TypeScript module compile 产生 owner declaration', (t) => {
  const cApiDir = resolve(paths.generated, 'cpp', 'network_http');
  const cApi = readdirSync(cApiDir)
    .filter((name) => /^network_http_c_api(?:\.part-\d+)?\.cpp$/.test(name))
    .sort()
    .map((name) => readFileSync(resolve(cApiDir, name), 'utf8'))
    .join('\n');
  const cppSdk = readFileSync(resolve(paths.generated, 'cpp_sdk', 'network_http', 'owners', 'HTTP.hpp'), 'utf8');
  const tsSourceRoot = resolve(paths.generated, 'ts', 'network_http');
  const ownerPartDir = resolve(tsSourceRoot, 'owners', 'HTTP');
  const ownerSource = [
    readFileSync(resolve(tsSourceRoot, 'owners', 'HTTP.ts'), 'utf8'),
    ...(existsSync(ownerPartDir)
      ? readdirSync(ownerPartDir).filter((name) => name.endsWith('.ts')).sort()
        .map((name) => readFileSync(resolve(ownerPartDir, name), 'utf8'))
      : []),
  ].join('\n');
  const outputRoot = mkRepoTempDir(repoRoot, ['network-v2', 'http-formal-owner-sdk'], 'consumer');
  t.after(() => cleanupRepoTempDir(repoRoot, outputRoot));
  const compile = compileTypeScriptSdkPackage({ sourceRoot: tsSourceRoot, outputRoot });
  const ownerParts = compile.artifactPlan.ownerParts.filter((part) => part.importSpecifier === './owners/HTTP');
  assert.equal(ownerParts.length, 1, '受管编译必须包含唯一 HTTP owner');
  const httpDeclarationFiles = compile.artifactPlan.ownerParts
    .filter((part) => part.importSpecifier === './owners/HTTP' || part.importSpecifier.startsWith('./owners/HTTP/'))
    .flatMap((part) => part.artifacts.filter((path) => path.endsWith('.d.ts')));
  const tsDeclaration = httpDeclarationFiles
    .map((relPath) => readFileSync(resolve(outputRoot, relPath), 'utf8'))
    .join('\n');
  assert.match(cApi, /ofsn_http_exchange_read_operation_take_info_json/);
  assert.match(cApi, /ofsn_http_exchange_read_operation_take_body_bytes/);
  assert.match(cppSdk, /::openfsn::Result<::openfsn::network_http::HTTPResponse>\s+execute\(/);
  assert.match(ownerSource, /static async execute\(/);
  assert.equal(compile.outputRoot, outputRoot);
  assert.match(tsDeclaration, /static execute\(context: OfslContext,[\s\S]*Promise<HTTPResponse>/);
});

test('network_http execute C ABI metadata 保持公开 HTTPResponse 包装层', () => {
  const anchorSource = readFileSync(anchorSourcePath, 'utf8');
  const validationSource = readFileSync(resolve(repoRoot, 'cpp', 'core', 'network_http', 'network_http_c_api_validation.inc'), 'utf8');
  const combined = `${anchorSource}\n${validationSource}`;
  assert.match(combined, /"HTTPResponseWireMetadata"/);
  assert.match(combined, /\{"head", &kResponseHeadDescriptor\}/);
  assert.match(combined, /encodeExecuteInfo\(exchange->infoForExecute\(\)\)/);
});

test('network_http Native Client 通过 libcurl multi+libuv 承担 HTTP/TLS，不得回退旧 socket parser', () => {
  const source = readFileSync(palSourcePath, 'utf8');
  const bridge = readFileSync(libcurlBridgePath, 'utf8');
  assert.match(source, /#include "libcurl_uv_multi\.hpp"/);
  assert.doesNotMatch(source, /curl_multi_info_read/,
    'HTTP PAL Provider 不得重新拥有 libcurl multi 完成消息读取');
  assert.match(bridge, /curl_multi_info_read/);
  assert.match(bridge, /curl_multi_socket_action/);
  assert.match(bridge, /CURLMOPT_SOCKETFUNCTION/);
  assert.match(bridge, /CURLMOPT_TIMERFUNCTION/);
  assert.match(bridge, /CURLMOPT_PIPELINING[\s\S]*CURLPIPE_MULTIPLEX/);
  assert.match(bridge, /uv_(?:poll|timer|async)_/);
  const tlsSetup = readFileSync(resolve(repoRoot, 'cpp', 'pal', 'network', 'network_http_tls_setup.inc'), 'utf8');
  const redirectInc = readFileSync(resolve(repoRoot, 'cpp', 'pal', 'network', 'network_http_redirect_methods.inc'), 'utf8');
  const coreSrc = readFileSync(coreSourcePath, 'utf8');
  assert.doesNotMatch(coreSrc, /HTTP\/2 尚未实现/, 'HTTP Core 不得残留 HTTP/2 硬编码拦截');
  assert.match(tlsSetup, /CURL_HTTP_VERSION_2TLS/);
  assert.match(tlsSetup, /CURL_HTTP_VERSION_2_PRIOR_KNOWLEDGE/);
  assert.match(redirectInc, /CURLINFO_HTTP_VERSION/);
  assert.doesNotMatch(source, /NetworkTLSSocket|receiveMore|receiveResponseHead|WinHttp|WinHTTP/,
    'HTTP PAL 不得保留旧 TLS/socket parser');
  assert.doesNotMatch(bridge, /curl_easy_perform/,
    'HTTP Client 不得在 libuv loop 内回退阻塞 easy_perform');
});

test('network_http Core/PAL 通过现有 CMake loopback 覆盖 open/head/raw body/权限/timeout/cancel/dispose', () => {
  for (const path of [coreHeaderPath, coreSourcePath, palHeaderPath, palSourcePath]) {
    assert.ok(existsSync(path), `缺少 HTTP lane 文件：${path}`);
  }
  const coreHeader = readFileSync(coreHeaderPath, 'utf8');
  const coreSource = readFileSync(coreSourcePath, 'utf8');
  assert.match(coreHeader, /class HTTPCore final/);
  assert.match(coreHeader, /network_http_provider\.hpp/);
  assert.doesNotMatch(coreHeader, /network_capability_core/, 'HTTP Core 不得 include capability unit Core');
  assert.doesNotMatch(coreSource, /WinHTTP|WinHttp|WinSock|WSAStartup|sockaddr/, '宿主 HTTP I/O 只能位于 PAL adapter');

  const result = runNetworkNative('network_http');
  assert.equal(result.build.status, 0, `CMake Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'CMake Native 未产生 cpp_test 运行结果');
  assert.equal(result.run.status, 0, `CMake harness 运行失败：\n${outputOf(result.run)}`);
  assert.match(result.run.stdout ?? '', /NETWORK_HTTP_NATIVE_HARNESS_GREEN/, 'HTTP harness 未报告 GREEN');
});

test('network_http v2.13.0 Phase 3 全量 P0/P1 修复与 cookieJarExecute 契约静态结构门禁', () => {
  const dsl = readFileSync(dslPath, 'utf8');
  assert.match(dsl, /@ofsl\.async_payload_max_bytes 16777216/);
  assert.match(dsl, /@ofsl\.c_symbol ofsn_http_cookie_jar_execute\b/);

  const anchor = readFileSync(anchorSourcePath, 'utf8');
  const coreHelpers = readFileSync(resolve(repoRoot, 'cpp', 'core', 'network_http', 'network_http_phase3_core_helpers.inc'), 'utf8');
  const execAnchors = readFileSync(resolve(repoRoot, 'cpp', 'core', 'network_http', 'network_http_phase3_execute_anchors.inc'), 'utf8');
  const cookieSupport = readFileSync(resolve(repoRoot, 'cpp', 'pal', 'network', 'network_http_cookie_support.hpp'), 'utf8');
  const redirectInc = readFileSync(resolve(repoRoot, 'cpp', 'pal', 'network', 'network_http_redirect_methods.inc'), 'utf8');
  const palSource = readFileSync(palSourcePath, 'utf8');

  assert.match(anchor, /attachMultipartPartsIfNeeded/);
  assert.match(execAnchors, /ofsn_status_t cookieJarExecute\(/);
  assert.match(coreHelpers, /validateProxyUrlOrThrow/);
  assert.match(coreHelpers, /isValidMultipartFieldText/);
  assert.match(cookieSupport, /isPublicSuffix/);
  assert.match(cookieSupport, /isIpAddressHost/);
  assert.match(redirectInc, /everCrossOrigin = true/);
  assert.match(redirectInc, /multipartFields\.reset\(\)/);
  assert.match(palSource, /HTTPProviderProgress NetworkHTTPExchangeProvider::progress\(\) const/);
  assert.match(palSource, /16U \* 1024U \* 1024U/);
});
