// @aiep ofsl-network-v2-3-http-plan#feature/network-http-contract
/**
 * @ofsl.file.module ofsl.network_http
 * @ofsl.file.idlModule network_http
 * @ofsl.file.generated_core_anchor_namespace ofsl::network_http
 * @ofsl.file.version 2.3.0
 * @ofsl.permission_definition {"id":"network.http.cancel","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.http.execute","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.http.open","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.http.read","kind":"assignable_action"}
 * @ofsl.permission_definition {"id":"network.http.write","kind":"assignable_action"}
 * @ofsl.error INVALID_ARG 1
 * @ofsl.error NOT_INITIALIZED 2
 * @ofsl.error NOT_SUPPORTED 3
 * @ofsl.error RESOURCE_EXHAUSTED 4
 * @ofsl.error BUSY 5
 * @ofsl.error TIMEOUT 6
 * @ofsl.error PERMISSION_DENIED 7
 * @ofsl.error INTERNAL 8
 */

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_http.NetworkProviderModeWire
 */
export const enum NetworkProviderModeWire {
  AUTO = 1,
  NATIVE = 2,
  BROWSER = 3,
  HOST_BRIDGE = 4,
  DIRECT = 5,
  WEBTRANSPORT_GATEWAY = 6,
  WEBSOCKET_GATEWAY = 7,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_http.NetworkTransportSemanticsWire
 */
export const enum NetworkTransportSemanticsWire {
  NATIVE = 1,
  REMOTE_STREAM = 2,
  REMOTE_DATAGRAM = 3,
  RELIABLE_TUNNEL = 4,
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_http.NetworkHeaderWire
 */
export interface NetworkHeaderWire {
  name: string;
  value: string;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_http.NetworkHeadersWire
 */
export interface NetworkHeadersWire {
  entries: NetworkHeaderWire[];
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_http.NetworkOperationOptionsWire
 */
export interface NetworkOperationOptionsWire {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_http.NetworkProviderIdentityWire
 */
export interface NetworkProviderIdentityWire {
  mode: NetworkProviderModeWire;
  name: string;
  version: string | null;
  capabilities: string[];
  limitations: string[];
  transportSemantics: NetworkTransportSemanticsWire | null;
}

/** @ofsl.action add
 * @ofsl.exposure internal
 * @ofsl.public_owner network_http.NetworkBytesWire
 */
export type NetworkBytesWire = bytes;

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPRedirectMode
 */
export const enum HTTPRedirectMode {
  MANUAL = 1,
  FOLLOW = 2,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPVersionPreference
 */
export const enum HTTPVersionPreference {
  AUTO = 1,
  HTTP1_1 = 2,
  HTTP2 = 3,
  HTTP3 = 4,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPVersion
 */
export const enum HTTPVersion {
  HTTP1_1 = 1,
  HTTP2 = 2,
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPBodyKind
 */
export const enum HTTPBodyKind {
  NONE = 1,
  BYTES = 2,
  MULTIPART = 3,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPMultipartPart
 */
export interface HTTPMultipartPart {
  headers: NetworkHeadersWire;
  offset: uint64;
  length: uint64;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPBody
 */
export interface HTTPBody {
  kind: HTTPBodyKind;
  parts: HTTPMultipartPart[] | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPRequest
 */
export interface HTTPRequest {
  method: string;
  url: string;
  headers: NetworkHeadersWire | null;
  body: HTTPBody | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPProxyOptions
 */
export interface HTTPProxyOptions {
  url: string;
  headers: NetworkHeadersWire | null;
}

/** @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPCookieSameSite
 */
export const enum HTTPCookieSameSite {
  STRICT = 1,
  LAX = 2,
  NONE = 3,
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPCookie
 */
export interface HTTPCookie {
  name: string;
  value: string;
  domain: string | null;
  path: string | null;
  expiresEpochMs: int64 | null;
  secure: boolean | null;
  httpOnly: boolean | null;
  sameSite: HTTPCookieSameSite | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPStreamRequest
 */
export interface HTTPStreamRequest {
  method: string;
  url: string;
  headers: NetworkHeadersWire | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPExecuteOptions
 * @remarks `rejectPrivateIp` 默认 true（拒绝私网/保留 IP）；受管/MiniApp 上下文不可关闭。
 */
export interface HTTPExecuteOptions {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
  maxResponseBytes: uint64 | null;
  redirect: HTTPRedirectMode | null;
  maxRedirects: uint16 | null;
  version: HTTPVersionPreference | null;
  decompress: boolean | null;
  proxy: HTTPProxyOptions | null;
  cookies: HTTPCookie[] | null;
  trustRef: string | null;
  range: HTTPByteRange | null;
  clientCertificateRef: string | null;
  clientPrivateKeyRef: string | null;
  pinnedCertSha256Hex: string | null;
  pinnedSpkiSha256Base64: string | null;
  connectAddress: string | null;
  sniHostname: string | null;
  rejectPrivateIp: boolean | null;
  udsPath: string | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPOpenOptions
 * @remarks `rejectPrivateIp` 默认 true（拒绝私网/保留 IP）；受管/MiniApp 上下文不可关闭。
 */
export interface HTTPOpenOptions {
  timeoutMs: uint32 | null;
  provider: NetworkProviderModeWire | null;
  redirect: HTTPRedirectMode | null;
  maxRedirects: uint16 | null;
  version: HTTPVersionPreference | null;
  decompress: boolean | null;
  maxChunkBytes: uint32 | null;
  trustRef: string | null;
  proxy: HTTPProxyOptions | null;
  cookies: HTTPCookie[] | null;
  range: HTTPByteRange | null;
  clientCertificateRef: string | null;
  clientPrivateKeyRef: string | null;
  pinnedCertSha256Hex: string | null;
  pinnedSpkiSha256Base64: string | null;
  connectAddress: string | null;
  sniHostname: string | null;
  rejectPrivateIp: boolean | null;
  udsPath: string | null;
  maxBufferedBytes: uint64 | null;
  cancelId: uint64 | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPByteRange
 */
export interface HTTPByteRange {
  start: uint64;
  end: uint64 | null;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPProgress
 */
export interface HTTPProgress {
  uploadedBytes: uint64;
  uploadTotalBytes: uint64 | null;
  downloadedBytes: uint64;
  downloadTotalBytes: uint64 | null;
  done: boolean;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPMultipartFormField
 */
export interface HTTPMultipartFormField {
  name: string;
  filename: string | null;
  contentType: string | null;
  data: NetworkBytesWire;
}

/**
 * 纯内存 Multipart 表单分片解析与构造条目（体载荷使用标准 Base64 编码）。
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.MultipartPartInfo
 */
export interface MultipartPartInfo {
  name: string;
  filename: string | null;
  contentType: string | null;
  headersJson: string;
  bodyBase64: string;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=cookieJarCreate destroy=cookieJarDispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_http.HTTPCookieJar
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface HTTPCookieJarRef {}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPChunk
 */
export interface HTTPChunk {
  data: NetworkBytesWire;
  end: boolean;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPResponseHead
 */
export interface HTTPResponseHead {
  status: uint16;
  version: HTTPVersion;
  headers: NetworkHeadersWire;
  setCookies: HTTPCookie[];
  provider: NetworkProviderIdentityWire;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.HTTPResponse
 */
export interface HTTPResponse {
  head: HTTPResponseHead;
  body: NetworkBytesWire;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.URLQueryEntry
 */
export interface URLQueryEntry {
  key: string;
  value: string;
}

/** @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner network_http.URLParts
 */
export interface URLParts {
  scheme: string;
  username: string | null;
  password: string | null;
  host: string;
  port: uint16 | null;
  path: string;
  query: string | null;
  fragment: string | null;
}

/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=open destroy=dispose
 * @ofsl.action add
 * @ofsl.exposure portable_api
 * @ofsl.public_owner network_http.HTTPExchange
 * @ofsl.resource_capability linearized
 * @ofsl.thread_safe true
 */
export interface HTTPExchangeRef {}

/**
 * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端受同源策略与 CORS 限制，需经受控网关转发（禁直连 Local）" android=supported ios=supported
 */
export default abstract class NetworkHttp {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTP
   * @ofsl.public_subject http
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_http_execute
   * @ofsl.public_method execute
   * @ofsl.generated_core_anchor ofsl::network_http::execute
   * @ofsl.async true
   * @ofsl.async_payload_max_bytes 16777216
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端 HTTP.execute 受 CORS/网关策略约束，禁止 Local 直连模式" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.execute
   * @ofsl.authorization_route legacy_literal
   */
  abstract execute(request: HTTPRequest, requestBody: NetworkBytesWire, options: HTTPExecuteOptions | null): HTTPResponse;

  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTP
   * @ofsl.public_subject http
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_http_open
   * @ofsl.public_method open
   * @ofsl.generated_core_anchor ofsl::network_http::open
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.open
   * @ofsl.authorization_route legacy_literal
   */
  abstract open(request: HTTPStreamRequest, options: HTTPOpenOptions | null): HTTPExchangeRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPExchange
   * @ofsl.public_subject exchange
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_http_exchange_write
   * @ofsl.public_method write
   * @ofsl.generated_core_anchor ofsl::network_http::write
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract write(exchange: HTTPExchangeRef, chunk: NetworkBytesWire, end: boolean, options: NetworkOperationOptionsWire | null): uint64;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPExchange
   * @ofsl.public_subject exchange
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_http_exchange_read
   * @ofsl.public_method read
   * @ofsl.generated_core_anchor ofsl::network_http::read
   * @ofsl.async true
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract read(exchange: HTTPExchangeRef, maxBytes: uint32, options: NetworkOperationOptionsWire | null): HTTPChunk;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPExchange
   * @ofsl.public_subject exchange
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_http_exchange_info
   * @ofsl.public_method info
   * @ofsl.generated_core_anchor ofsl::network_http::info
   * @ofsl.thread_safe true
   * @ofsl.throws NOT_INITIALIZED,BUSY,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract info(exchange: HTTPExchangeRef): HTTPResponseHead;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPExchange
   * @ofsl.public_subject exchange
   * @ofsl.public_verb cancel
   * @ofsl.c_symbol ofsn_http_exchange_cancel
   * @ofsl.public_method cancel
   * @ofsl.generated_core_anchor ofsl::network_http::cancel
   * @ofsl.thread_safe true
   * @ofsl.throws PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.cancel
   * @ofsl.authorization_route legacy_literal
   */
  abstract cancel(exchange: HTTPExchangeRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPExchange
   * @ofsl.c_symbol ofsn_http_exchange_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_http::dispose
   * @ofsl.thread_safe true
   * @ofsl.authorization_route legacy_literal
   */
  abstract dispose(exchange: HTTPExchangeRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPURL
   * @ofsl.public_subject http_url
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_http_url_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::network_http::urlParse
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,RESOURCE_EXHAUSTED,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract urlParse(input: string): URLParts;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPURL
   * @ofsl.public_subject http_url
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_http_url_format
   * @ofsl.public_method format
   * @ofsl.generated_core_anchor ofsl::network_http::urlFormat
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,RESOURCE_EXHAUSTED,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract urlFormat(parts: URLParts): string;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPURL
   * @ofsl.public_subject http_url_query
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_http_url_query_parse
   * @ofsl.public_method parseQuery
   * @ofsl.generated_core_anchor ofsl::network_http::urlQueryParse
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,RESOURCE_EXHAUSTED,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract urlQueryParse(query: string): URLQueryEntry[];

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPURL
   * @ofsl.public_subject http_url_query
   * @ofsl.public_verb format
   * @ofsl.c_symbol ofsn_http_url_query_format
   * @ofsl.public_method formatQuery
   * @ofsl.generated_core_anchor ofsl::network_http::urlQueryFormat
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,RESOURCE_EXHAUSTED,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract urlQueryFormat(entries: URLQueryEntry[]): string;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTP
   * @ofsl.public_subject http_proxy
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_http_proxy_execute
   * @ofsl.public_method executeWithProxy
   * @ofsl.generated_core_anchor ofsl::network_http::executeWithProxy
   * @ofsl.async true
   * @ofsl.async_payload_max_bytes 16777216
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器安全沙箱禁止自定义 HTTP 代理与底层传输选项" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.execute
   * @ofsl.authorization_route legacy_literal
   */
  abstract executeWithProxy(request: HTTPRequest, requestBody: NetworkBytesWire, options: HTTPExecuteOptions): HTTPResponse;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTP
   * @ofsl.public_subject http_multipart
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_http_multipart_execute
   * @ofsl.public_method executeMultipart
   * @ofsl.generated_core_anchor ofsl::network_http::executeMultipart
   * @ofsl.async true
   * @ofsl.async_payload_max_bytes 16777216
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端 Multipart 请求受 CORS/网关策略约束，禁止 Local 直连" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.execute
   * @ofsl.authorization_route legacy_literal
   */
  abstract executeMultipart(request: HTTPRequest, fields: HTTPMultipartFormField[], options: HTTPExecuteOptions | null): HTTPResponse;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPExchange
   * @ofsl.public_subject exchange_progress
   * @ofsl.public_verb info
   * @ofsl.c_symbol ofsn_http_exchange_progress_info
   * @ofsl.public_method progress
   * @ofsl.generated_core_anchor ofsl::network_http::progress
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=gateway web_reason="浏览器端 HTTP 进度受网关流式传输限制" android=supported ios=supported
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract progress(exchange: HTTPExchangeRef): HTTPProgress;

  /**
   * @ofsl.resource_result independent
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPCookieJar
   * @ofsl.public_subject cookie_jar
   * @ofsl.public_verb open
   * @ofsl.c_symbol ofsn_http_cookie_jar_open
   * @ofsl.public_method create
   * @ofsl.generated_core_anchor ofsl::network_http::cookieJarCreate
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱由宿主管理 Cookie，不支持原生跨请求 Cookie Jar" android=supported ios=supported
   * @ofsl.throws RESOURCE_EXHAUSTED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.open
   * @ofsl.authorization_route legacy_literal
   */
  abstract cookieJarCreate(): HTTPCookieJarRef;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPCookieJar
   * @ofsl.public_subject cookie_jar
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_http_cookie_jar_write
   * @ofsl.public_method setCookie
   * @ofsl.generated_core_anchor ofsl::network_http::cookieJarSet
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止手动写入原生 Cookie Jar" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,RESOURCE_EXHAUSTED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract cookieJarSet(jar: HTTPCookieJarRef, url: string, cookie: HTTPCookie): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPCookieJar
   * @ofsl.public_subject cookie_jar
   * @ofsl.public_verb read
   * @ofsl.c_symbol ofsn_http_cookie_jar_read
   * @ofsl.public_method getCookies
   * @ofsl.generated_core_anchor ofsl::network_http::cookieJarList
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止读取原生 Cookie Jar" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.read
   * @ofsl.authorization_route legacy_literal
   */
  abstract cookieJarList(jar: HTTPCookieJarRef, url: string): HTTPCookie[];

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPCookieJar
   * @ofsl.public_subject cookie_jar_reset
   * @ofsl.public_verb write
   * @ofsl.c_symbol ofsn_http_cookie_jar_reset_write
   * @ofsl.public_method clear
   * @ofsl.generated_core_anchor ofsl::network_http::cookieJarClear
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱禁止清空原生 Cookie Jar" android=supported ios=supported
   * @ofsl.throws NOT_INITIALIZED,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.write
   * @ofsl.authorization_route legacy_literal
   */
  abstract cookieJarClear(jar: HTTPCookieJarRef): void;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPCookieJar
   * @ofsl.public_subject cookie_jar
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_http_cookie_jar_execute
   * @ofsl.public_method execute
   * @ofsl.generated_core_anchor ofsl::network_http::cookieJarExecute
   * @ofsl.async true
   * @ofsl.async_payload_max_bytes 16777216
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱由宿主管理 Cookie，不支持绑定原生 Cookie Jar 发起请求" android=supported ios=supported
   * @ofsl.throws INVALID_ARG,NOT_INITIALIZED,NOT_SUPPORTED,RESOURCE_EXHAUSTED,BUSY,TIMEOUT,PERMISSION_DENIED,INTERNAL
   * @ofsl.requires network.http.execute
   * @ofsl.authorization_route legacy_literal
   */
  abstract cookieJarExecute(jar: HTTPCookieJarRef, request: HTTPRequest, requestBody: NetworkBytesWire, options: HTTPExecuteOptions | null): HTTPResponse;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPCookieJar
   * @ofsl.c_symbol ofsn_http_cookie_jar_destroy
   * @ofsl.public_method dispose
   * @ofsl.generated_core_anchor ofsl::network_http::cookieJarDispose
   * @ofsl.thread_safe true
   * @ofsl.target_support windows=supported linux=supported macos=supported web=unsupported web_reason="浏览器沙箱不支持原生 Cookie Jar" android=supported ios=supported
   * @ofsl.authorization_route legacy_literal
   */
  abstract cookieJarDispose(jar: HTTPCookieJarRef): void;

  /**
   * 根据文件扩展名或文件名查表解析规范 MIME 类型（未知返回 application/octet-stream）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPMime
   * @ofsl.public_subject http_mime_extension
   * @ofsl.public_verb resolve
   * @ofsl.c_symbol ofsn_http_mime_extension_resolve
   * @ofsl.public_method lookupByExtension
   * @ofsl.generated_core_anchor ofsl::network_http::mimeLookupByExtension
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,RESOURCE_EXHAUSTED,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract mimeLookupByExtension(extensionOrName: string): string;

  /**
   * 基于魔数前缀字节嗅探内容 MIME 类型（按 WHATWG MIME Sniffing 常见签名匹配）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPMime
   * @ofsl.public_subject http_mime_bytes
   * @ofsl.public_verb inspect
   * @ofsl.c_symbol ofsn_http_mime_bytes_inspect
   * @ofsl.public_method sniffBytes
   * @ofsl.generated_core_anchor ofsl::network_http::mimeSniffBytes
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,RESOURCE_EXHAUSTED,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract mimeSniffBytes(headerBytes: Uint8Array): string;

  /**
   * 按 RFC 9110 语法严格校验 Content-Type 头字段合法性（拒绝 CRLF 注入与非法字符）。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPMime
   * @ofsl.public_subject http_mime_content_type
   * @ofsl.public_verb validate
   * @ofsl.c_symbol ofsn_http_mime_content_type_validate
   * @ofsl.public_method validateContentType
   * @ofsl.generated_core_anchor ofsl::network_http::mimeValidateContentType
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract mimeValidateContentType(contentType: string): boolean;

  /**
   * 按 RFC 7578 有界解析 multipart/form-data 请求体为结构化分片列表。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPMultipart
   * @ofsl.public_subject http_multipart_payload
   * @ofsl.public_verb parse
   * @ofsl.c_symbol ofsn_http_multipart_payload_parse
   * @ofsl.public_method parse
   * @ofsl.generated_core_anchor ofsl::network_http::multipartParse
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,RESOURCE_EXHAUSTED,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract multipartParse(
    body: Uint8Array,
    boundary: string,
    maxParts: uint32,
    maxPartBytes: uint64,
  ): MultipartPartInfo[];

  /**
   * 将结构化分片列表与合法 boundary 编码为 RFC 7578 multipart/form-data 字节流。
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner network_http.HTTPMultipart
   * @ofsl.public_subject http_multipart_payload
   * @ofsl.public_verb encode
   * @ofsl.c_symbol ofsn_http_multipart_payload_encode
   * @ofsl.public_method build
   * @ofsl.generated_core_anchor ofsl::network_http::multipartBuild
   * @ofsl.target_support windows=supported linux=supported macos=supported web=supported android=supported ios=supported
   * @ofsl.thread_safe true
   * @ofsl.throws INVALID_ARG,RESOURCE_EXHAUSTED,INTERNAL
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  abstract multipartBuild(parts: MultipartPartInfo[], boundary: string): Uint8Array;
}
