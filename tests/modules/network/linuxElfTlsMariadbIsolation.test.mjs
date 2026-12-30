// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-verification
// Linux ELF 符号隔离与同进程 AWS-LC + OpenSSL 3.0 / libmariadb 并发门禁测试（Plan0010 P5.4 / Network Plan0012 N5 第 4 项）。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { resolveOfslOutputLayoutBinding } from '../../../scripts/lib/ofsl-output-layout.mjs';
import { runCommandResult } from '../../framework/run-command.mjs';
import { generateTestPkiBundle } from '../../network_quic/testCerts.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const FORBIDDEN_INTERNAL_SYMBOL_RE = /^(?:OPENSSL_|SSL_|EVP_|CRYPTO_|ASN1_|BIO_|BN_|EC_|RSA_|X509_|PEM_|HMAC_|SHA\d|AES_|CHACHA|POLY1305|BORINGSSL_|AWS_LC_|bssl::|ZSTD_|Brotli|lzma_|BZ2_|nghttp2_|nghttp3_|ngtcp2_|llhttp_|curl_|uv_|sqlite3_|_Z(?:N|NK|TS|TI|TV|GVZN)\d*Botan)/u;

function listNativeSharedLibraries(nativeRoot) {
  const results = [];
  if (!existsSync(nativeRoot)) return results;
  for (const entry of readdirSync(nativeRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dirPath = resolve(nativeRoot, entry.name);
    for (const file of readdirSync(dirPath, { withFileTypes: true })) {
      if (!file.isFile()) continue;
      if (/^libofsl_.*\.so(?:\.\d+)*$/u.test(file.name)) {
        results.push({
          dirName: entry.name,
          fileName: file.name,
          fullPath: resolve(dirPath, file.name),
          mtimeMs: statSync(resolve(dirPath, file.name)).mtimeMs,
        });
      }
    }
  }
  return results.sort((a, b) => a.fullPath.localeCompare(b.fullPath));
}

function parseNmDefinedSymbols(soPath) {
  const res = runCommandResult('nm', ['-D', '--defined-only', soPath], {
    cwd: repoRoot,
    timeout: 30_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(res.error, undefined, res.error?.message);
  assert.equal(res.status, 0, `nm 执行失败 (${soPath}):\n${res.stderr}`);
  const symbols = [];
  for (const rawLine of (res.stdout ?? '').split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/u);
    const type = parts.length >= 2 ? parts.at(-2) : '';
    const name = parts.at(-1);
    // nm -D 中小写类型（t/w/d/r/b）属于 STB_LOCAL 局部符号（例如 --version-script local:* 折叠后的模板），非动态导出符号。
    if (name && type && /^[A-Z]$/u.test(type)) {
      symbols.push(name);
    }
  }
  return symbols;
}

function findHostMariadbLibrary(nativeRoot) {
  const candidates = [
    process.env.OFSL_MARIADB_LIB_PATH,
    resolve(nativeRoot, 'database', 'libmariadb.so.3'),
    resolve(nativeRoot, 'database', 'libmariadb.so'),
    '/usr/lib/x86_64-linux-gnu/libmariadb.so.3',
    '/usr/lib/x86_64-linux-gnu/libmariadb.so',
    '/usr/lib/libmariadb.so.3',
    '/usr/lib/libmariadb.so',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) ?? '';
}

const CPP_ISOLATION_HARNESS = String.raw`
// Linux 同进程 dlopen 符号隔离与并发 TLS 握手压力验证夹具
#include <dlfcn.h>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

using ofsn_status_t = std::int32_t;
constexpr ofsn_status_t kOfsnOk = 0;
constexpr std::uint32_t kPurposeTrust = 1;
constexpr std::uint32_t kPurposeCert = 2;
constexpr std::uint32_t kPurposeKey = 3;

struct ofsn_context_t;
struct ofsn_server_listener_t;
struct ofsn_server_session_t;
struct ofsn_server_listen_operation_t;
struct ofsn_server_listener_accept_operation_t;
struct ofsn_server_session_read_operation_t;
struct ofsn_server_session_write_operation_t;
struct ofsn_tcp_socket_t;
struct ofsn_tcp_connect_operation_t;
struct ofsn_tcp_socket_read_operation_t;
struct ofsn_tcp_socket_write_operation_t;

using ResolveMaterialFn = ofsn_status_t (*)(void*, const char*, std::uint64_t, std::uint32_t,
    std::uint64_t, const std::uint8_t**, std::uint64_t*, void**);
using ReleaseMaterialFn = void (*)(void*, void*);

struct MaterialStore final {
  std::map<std::string, std::vector<std::uint8_t>> files;
};

ofsn_status_t resolveMaterial(void* userData, const char* ref, std::uint64_t refLen,
    std::uint32_t purpose, std::uint64_t maxBytes, const std::uint8_t** outBytes,
    std::uint64_t* outLen, void** outToken) noexcept {
  (void)purpose;
  auto* store = static_cast<MaterialStore*>(userData);
  const std::string key(ref, static_cast<std::size_t>(refLen));
  const auto it = store->files.find(key);
  if (it == store->files.end() || it->second.empty() || it->second.size() > maxBytes) {
    return -9;
  }
  *outBytes = it->second.data();
  *outLen = static_cast<std::uint64_t>(it->second.size());
  *outToken = new std::uint8_t{1};
  return kOfsnOk;
}

void releaseMaterial(void*, void* token) noexcept {
  delete static_cast<std::uint8_t*>(token);
}

std::vector<std::uint8_t> readBytes(const char* path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) throw std::runtime_error(std::string("读取证书失败: ") + path);
  return std::vector<std::uint8_t>(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

template <typename Fn>
Fn loadSym(void* lib, const char* name) {
  ::dlerror();
  void* sym = ::dlsym(lib, name);
  const char* err = ::dlerror();
  if (err != nullptr || sym == nullptr) {
    throw std::runtime_error(std::string("dlsym 失败: ") + name + " (" + (err ? err : "null") + ")");
  }
  return reinterpret_cast<Fn>(sym);
}

template <typename Op, typename PollFn>
void waitOp(Op* op, PollFn pollFn, const char* label) {
  std::int32_t state = 0;
  for (int i = 0; i < 10000; ++i) {
    const ofsn_status_t st = pollFn(op, &state);
    if (st != kOfsnOk) throw std::runtime_error(std::string(label) + " poll 失败");
    if (state != 0) return;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  throw std::runtime_error(std::string(label) + " 超时");
}

std::uint16_t parsePortFromInfo(const std::string& json) {
  const auto keyPos = json.find("\"port\":");
  if (keyPos == std::string::npos) throw std::runtime_error("listener info 缺少 port: " + json);
  std::size_t idx = keyPos + 7;
  while (idx < json.size() && (json[idx] == ' ' || json[idx] == '\t')) ++idx;
  std::uint16_t port = 0;
  while (idx < json.size() && json[idx] >= '0' && json[idx] <= '9') {
    port = static_cast<std::uint16_t>(port * 10U + static_cast<unsigned>(json[idx] - '0'));
    ++idx;
  }
  if (port == 0) throw std::runtime_error("解析端口无效: " + json);
  return port;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc < 8) {
      std::cerr << "参数不足\n";
      return 2;
    }
    const char* runtimeSoPath = argv[1];
    const char* serverSoPath = argv[2];
    const char* tcpSoPath = argv[3];
    const char* caPath = argv[4];
    const char* certPath = argv[5];
    const char* keyPath = argv[6];
    const std::string mariadbSoPath = argv[7];

    // 1. 以 RTLD_GLOBAL 先加载系统 OpenSSL 3.0（以及可选 libmariadb.so），模拟真实插件/DB 宿主全局符号空间
    void* libCrypto = ::dlopen("/usr/lib/x86_64-linux-gnu/libcrypto.so.3", RTLD_NOW | RTLD_GLOBAL);
    if (!libCrypto) throw std::runtime_error(std::string("dlopen libcrypto.so.3 失败: ") + ::dlerror());
    void* libSsl = ::dlopen("/usr/lib/x86_64-linux-gnu/libssl.so.3", RTLD_NOW | RTLD_GLOBAL);
    if (!libSsl) throw std::runtime_error(std::string("dlopen libssl.so.3 失败: ") + ::dlerror());

    void* libMaria = nullptr;
    if (!mariadbSoPath.empty()) {
      libMaria = ::dlopen(mariadbSoPath.c_str(), RTLD_NOW | RTLD_GLOBAL);
      if (!libMaria) throw std::runtime_error(std::string("dlopen libmariadb 失败: ") + ::dlerror());
    }

    // 2. 在同一进程内加载隐藏 AWS-LC 的 OFSL Network runtime 与 TCP/Server 模块
    void* libRuntime = ::dlopen(runtimeSoPath, RTLD_NOW | RTLD_LOCAL);
    if (!libRuntime) throw std::runtime_error(std::string("dlopen runtime 失败: ") + ::dlerror());
    void* libServer = ::dlopen(serverSoPath, RTLD_NOW | RTLD_LOCAL);
    if (!libServer) throw std::runtime_error(std::string("dlopen network_server 失败: ") + ::dlerror());
    void* libTcp = ::dlopen(tcpSoPath, RTLD_NOW | RTLD_LOCAL);
    if (!libTcp) throw std::runtime_error(std::string("dlopen network_tcp 失败: ") + ::dlerror());

    auto abiMajor = loadSym<std::uint32_t (*)()>(libRuntime, "ofsn_network_runtime_abi_major");
    auto buildId = loadSym<const char* (*)()>(libRuntime, "ofsn_network_runtime_build_id");
    if (abiMajor() != 1U || buildId() == nullptr || std::strlen(buildId()) < 16U) {
      throw std::runtime_error("runtime ABI/BuildId 异常");
    }

    // 3. 解析系统 OpenSSL 3.0 API
    auto fnOpenSslInitSsl = loadSym<int (*)(std::uint64_t, const void*)>(libSsl, "OPENSSL_init_ssl");
    auto fnTlsClientMethod = loadSym<const void* (*)()>(libSsl, "TLS_client_method");
    auto fnSslCtxNew = loadSym<void* (*)(const void*)>(libSsl, "SSL_CTX_new");
    auto fnSslCtxFree = loadSym<void (*)(void*)>(libSsl, "SSL_CTX_free");
    auto fnSslNew = loadSym<void* (*)(void*)>(libSsl, "SSL_new");
    auto fnSslFree = loadSym<void (*)(void*)>(libSsl, "SSL_free");
    auto fnEvpMdCtxNew = loadSym<void* (*)()>(libCrypto, "EVP_MD_CTX_new");
    auto fnEvpMdCtxFree = loadSym<void (*)(void*)>(libCrypto, "EVP_MD_CTX_free");
    auto fnEvpSha256 = loadSym<const void* (*)()>(libCrypto, "EVP_sha256");
    auto fnEvpDigestInit = loadSym<int (*)(void*, const void*, void*)>(libCrypto, "EVP_DigestInit_ex");
    auto fnEvpDigestUpdate = loadSym<int (*)(void*, const void*, std::size_t)>(libCrypto, "EVP_DigestUpdate");
    auto fnEvpDigestFinal = loadSym<int (*)(void*, unsigned char*, unsigned int*)>(libCrypto, "EVP_DigestFinal_ex");
    auto fnRandBytes = loadSym<int (*)(unsigned char*, int)>(libCrypto, "RAND_bytes");
    fnOpenSslInitSsl(0ULL, nullptr);

    // 4. 解析可选 libmariadb 客户端 API
    int (*fnMysqlServerInit)(int, char**, char**) = nullptr;
    void (*fnMysqlServerEnd)() = nullptr;
    void* (*fnMysqlInit)(void*) = nullptr;
    void (*fnMysqlClose)(void*) = nullptr;
    int (*fnMysqlOptionsv)(void*, int, ...) = nullptr;
    if (libMaria) {
      fnMysqlServerInit = loadSym<int (*)(int, char**, char**)>(libMaria, "mysql_server_init");
      fnMysqlServerEnd = loadSym<void (*)()>(libMaria, "mysql_server_end");
      fnMysqlInit = loadSym<void* (*)(void*)>(libMaria, "mysql_init");
      fnMysqlClose = loadSym<void (*)(void*)>(libMaria, "mysql_close");
      fnMysqlOptionsv = loadSym<int (*)(void*, int, ...)>(libMaria, "mysql_optionsv");
      if (fnMysqlServerInit(0, nullptr, nullptr) != 0) throw std::runtime_error("mysql_server_init 失败");
    }

    // 5. 解析 OFSL Server/TCP C ABI
    auto fnCreateCtx = loadSym<ofsn_status_t (*)(const std::uint8_t*, std::uint64_t, ofsn_context_t**)>(libServer, "ofsn_context_create_from_json");
    auto fnDestroyCtx = loadSym<ofsn_status_t (*)(ofsn_context_t*)>(libServer, "ofsn_context_destroy");
    auto fnSetTls = loadSym<ofsn_status_t (*)(ofsn_context_t*, ResolveMaterialFn, ReleaseMaterialFn, void*)>(libServer, "ofsn_context_set_tls_material_resolver");

    auto fnListen = loadSym<ofsn_status_t (*)(const ofsn_context_t*, const std::uint8_t*, std::uint64_t, ofsn_server_listen_operation_t**)>(libServer, "ofsn_server_listen");
    auto fnListenPoll = loadSym<ofsn_status_t (*)(ofsn_server_listen_operation_t*, std::int32_t*)>(libServer, "ofsn_server_listen_operation_poll");
    auto fnListenTake = loadSym<ofsn_status_t (*)(ofsn_server_listen_operation_t*, ofsn_server_listener_t**)>(libServer, "ofsn_server_listen_operation_take_listener");
    auto fnListenDestroy = loadSym<ofsn_status_t (*)(ofsn_server_listen_operation_t*)>(libServer, "ofsn_server_listen_operation_destroy");
    auto fnListenerInfo = loadSym<ofsn_status_t (*)(const ofsn_context_t*, ofsn_server_listener_t*, std::uint8_t*, std::uint64_t, std::uint64_t*)>(libServer, "ofsn_server_listener_info");
    auto fnListenerDestroy = loadSym<ofsn_status_t (*)(ofsn_server_listener_t*)>(libServer, "ofsn_server_listener_destroy");
    auto fnAccept = loadSym<ofsn_status_t (*)(const ofsn_context_t*, ofsn_server_listener_t*, const std::uint8_t*, std::uint64_t, ofsn_server_listener_accept_operation_t**)>(libServer, "ofsn_server_listener_accept");
    auto fnAcceptPoll = loadSym<ofsn_status_t (*)(ofsn_server_listener_accept_operation_t*, std::int32_t*)>(libServer, "ofsn_server_listener_accept_operation_poll");
    auto fnAcceptTake = loadSym<ofsn_status_t (*)(ofsn_server_listener_accept_operation_t*, ofsn_server_session_t**)>(libServer, "ofsn_server_listener_accept_operation_take_session");
    auto fnAcceptDestroy = loadSym<ofsn_status_t (*)(ofsn_server_listener_accept_operation_t*)>(libServer, "ofsn_server_listener_accept_operation_destroy");
    auto fnSessRead = loadSym<ofsn_status_t (*)(const ofsn_context_t*, ofsn_server_session_t*, const std::uint8_t*, std::uint64_t, ofsn_server_session_read_operation_t**)>(libServer, "ofsn_server_session_read");
    auto fnSessReadPoll = loadSym<ofsn_status_t (*)(ofsn_server_session_read_operation_t*, std::int32_t*)>(libServer, "ofsn_server_session_read_operation_poll");
    auto fnSessReadDestroy = loadSym<ofsn_status_t (*)(ofsn_server_session_read_operation_t*)>(libServer, "ofsn_server_session_read_operation_destroy");
    auto fnSessWrite = loadSym<ofsn_status_t (*)(const ofsn_context_t*, ofsn_server_session_t*, const std::uint8_t*, std::uint64_t, const std::uint8_t*, std::uint64_t, const std::uint8_t*, std::uint64_t, ofsn_server_session_write_operation_t**)>(libServer, "ofsn_server_session_write");
    auto fnSessWritePoll = loadSym<ofsn_status_t (*)(ofsn_server_session_write_operation_t*, std::int32_t*)>(libServer, "ofsn_server_session_write_operation_poll");
    auto fnSessWriteTake = loadSym<ofsn_status_t (*)(ofsn_server_session_write_operation_t*)>(libServer, "ofsn_server_session_write_operation_take");
    auto fnSessWriteDestroy = loadSym<ofsn_status_t (*)(ofsn_server_session_write_operation_t*)>(libServer, "ofsn_server_session_write_operation_destroy");
    auto fnSessDestroy = loadSym<ofsn_status_t (*)(ofsn_server_session_t*)>(libServer, "ofsn_server_session_destroy");

    auto fnTcpSetTls = loadSym<ofsn_status_t (*)(ofsn_context_t*, ResolveMaterialFn, ReleaseMaterialFn, void*)>(libTcp, "ofsn_context_set_tls_material_resolver");
    auto fnTcpCreateCtx = loadSym<ofsn_status_t (*)(const std::uint8_t*, std::uint64_t, ofsn_context_t**)>(libTcp, "ofsn_context_create_from_json");
    auto fnTcpDestroyCtx = loadSym<ofsn_status_t (*)(ofsn_context_t*)>(libTcp, "ofsn_context_destroy");
    auto fnTcpConnect = loadSym<ofsn_status_t (*)(const ofsn_context_t*, const std::uint8_t*, std::uint64_t, const std::uint8_t*, std::uint64_t, ofsn_tcp_connect_operation_t**)>(libTcp, "ofsn_tcp_connect");
    auto fnTcpConnPoll = loadSym<ofsn_status_t (*)(ofsn_tcp_connect_operation_t*, std::int32_t*)>(libTcp, "ofsn_tcp_connect_operation_poll");
    auto fnTcpConnTake = loadSym<ofsn_status_t (*)(ofsn_tcp_connect_operation_t*, ofsn_tcp_socket_t**)>(libTcp, "ofsn_tcp_connect_operation_take_socket");
    auto fnTcpConnDestroy = loadSym<ofsn_status_t (*)(ofsn_tcp_connect_operation_t*)>(libTcp, "ofsn_tcp_connect_operation_destroy");
    auto fnTcpWrite = loadSym<ofsn_status_t (*)(const ofsn_context_t*, ofsn_tcp_socket_t*, const std::uint8_t*, std::uint64_t, const std::uint8_t*, std::uint64_t, ofsn_tcp_socket_write_operation_t**)>(libTcp, "ofsn_tcp_socket_write");
    auto fnTcpWritePoll = loadSym<ofsn_status_t (*)(ofsn_tcp_socket_write_operation_t*, std::int32_t*)>(libTcp, "ofsn_tcp_socket_write_operation_poll");
    auto fnTcpWriteTake = loadSym<ofsn_status_t (*)(ofsn_tcp_socket_write_operation_t*, std::uint64_t*)>(libTcp, "ofsn_tcp_socket_write_operation_take_scalar");
    auto fnTcpWriteDestroy = loadSym<ofsn_status_t (*)(ofsn_tcp_socket_write_operation_t*)>(libTcp, "ofsn_tcp_socket_write_operation_destroy");
    auto fnTcpRead = loadSym<ofsn_status_t (*)(const ofsn_context_t*, ofsn_tcp_socket_t*, std::uint32_t, const std::uint8_t*, std::uint64_t, ofsn_tcp_socket_read_operation_t**)>(libTcp, "ofsn_tcp_socket_read");
    auto fnTcpReadPoll = loadSym<ofsn_status_t (*)(ofsn_tcp_socket_read_operation_t*, std::int32_t*)>(libTcp, "ofsn_tcp_socket_read_operation_poll");
    auto fnTcpReadTake = loadSym<ofsn_status_t (*)(ofsn_tcp_socket_read_operation_t*, std::uint8_t*, std::uint64_t, std::uint64_t*)>(libTcp, "ofsn_tcp_socket_read_operation_take_bytes");
    auto fnTcpReadDestroy = loadSym<ofsn_status_t (*)(ofsn_tcp_socket_read_operation_t*)>(libTcp, "ofsn_tcp_socket_read_operation_destroy");
    auto fnTcpSockDestroy = loadSym<ofsn_status_t (*)(ofsn_tcp_socket_t*)>(libTcp, "ofsn_tcp_socket_destroy");

    MaterialStore store;
    store.files["ca"] = readBytes(caPath);
    store.files["cert"] = readBytes(certPath);
    store.files["key"] = readBytes(keyPath);

    const std::string srvPerms = "[\"network.server.listen\",\"network.server.accept\",\"network.server.read\",\"network.server.write\",\"network.server.close\"]";
    const std::string cliPerms = "[\"network.tcp.connect\",\"network.tcp.read\",\"network.tcp.write\"]";
    ofsn_context_t* srvCtx = nullptr;
    ofsn_context_t* cliCtx = nullptr;
    if (fnCreateCtx(reinterpret_cast<const std::uint8_t*>(srvPerms.data()), srvPerms.size(), &srvCtx) != kOfsnOk) throw std::runtime_error("srvCtx 失败");
    if (fnTcpCreateCtx(reinterpret_cast<const std::uint8_t*>(cliPerms.data()), cliPerms.size(), &cliCtx) != kOfsnOk) throw std::runtime_error("cliCtx 失败");
    if (fnSetTls(srvCtx, resolveMaterial, releaseMaterial, &store) != kOfsnOk) throw std::runtime_error("srv SetTls 失败");
    if (fnTcpSetTls(cliCtx, resolveMaterial, releaseMaterial, &store) != kOfsnOk) throw std::runtime_error("cli SetTls 失败");

    const std::string listenOpts =
        "{\"endpoint\":{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0},"
        "\"limits\":null,\"placement\":1,\"protocol\":1,\"provider\":2,"
        "\"tls\":{\"alpnProtocols\":null,\"certificateRef\":\"cert\",\"clientTrustRef\":null,"
        "\"enableHttp2\":false,\"enableHttp3\":false,\"mode\":2,\"privateKeyRef\":\"key\",\"requireClientCert\":false},"
        "\"udsPath\":null}";
    ofsn_server_listen_operation_t* listenOp = nullptr;
    if (fnListen(srvCtx, reinterpret_cast<const std::uint8_t*>(listenOpts.data()), listenOpts.size(), &listenOp) != kOfsnOk) {
      throw std::runtime_error("ofsn_server_listen 启动失败");
    }
    waitOp(listenOp, fnListenPoll, "listen");
    ofsn_server_listener_t* listener = nullptr;
    if (fnListenTake(listenOp, &listener) != kOfsnOk || !listener) throw std::runtime_error("take listener 失败");
    fnListenDestroy(listenOp);

    std::vector<std::uint8_t> infoBuf(4096U, 0);
    std::uint64_t infoLen = 0;
    if (fnListenerInfo(srvCtx, listener, infoBuf.data(), infoBuf.size(), &infoLen) != kOfsnOk) throw std::runtime_error("listenerInfo 失败");
    const std::uint16_t port = parsePortFromInfo(std::string(reinterpret_cast<const char*>(infoBuf.data()), infoLen));

    constexpr int kRounds = 6;
    std::atomic<bool> failed{false};
    std::string errorMessage;
    std::mutex errMutex;
    auto recordErr = [&](const std::string& msg) {
      failed.store(true);
      std::lock_guard<std::mutex> lk(errMutex);
      if (errorMessage.empty()) errorMessage = msg;
    };

    // 服务端接收循环线程（AWS-LC TLS terminate）
    std::thread serverThread([&] {
      try {
        for (int i = 0; i < kRounds; ++i) {
          const std::string accOpts = "{\"provider\":2,\"timeoutMs\":5000}";
          ofsn_server_listener_accept_operation_t* accOp = nullptr;
          if (fnAccept(srvCtx, listener, reinterpret_cast<const std::uint8_t*>(accOpts.data()), accOpts.size(), &accOp) != kOfsnOk) {
            throw std::runtime_error("accept 启动失败");
          }
          waitOp(accOp, fnAcceptPoll, "accept");
          ofsn_server_session_t* sess = nullptr;
          if (fnAcceptTake(accOp, &sess) != kOfsnOk || !sess) throw std::runtime_error("accept take 失败");
          fnAcceptDestroy(accOp);

          struct SessGuard {
            ofsn_server_session_t* s;
            decltype(fnSessDestroy) d;
            ~SessGuard() noexcept { if (s) d(s); }
          } sessGuard{sess, fnSessDestroy};

          const std::string readOpts = "{\"maxBytes\":1024,\"timeoutMs\":5000}";
          ofsn_server_session_read_operation_t* rOp = nullptr;
          if (fnSessRead(srvCtx, sess, reinterpret_cast<const std::uint8_t*>(readOpts.data()), readOpts.size(), &rOp) != kOfsnOk) {
            throw std::runtime_error("sess read 启动失败");
          }
          waitOp(rOp, fnSessReadPoll, "sessRead");
          fnSessReadDestroy(rOp);

          const std::string frameInfo = "{\"end\":true,\"kind\":\"tcp\"}";
          const std::string reply = "awslc-ok";
          const std::string wrOpts = "{\"provider\":2,\"timeoutMs\":5000}";
          ofsn_server_session_write_operation_t* wOp = nullptr;
          if (fnSessWrite(srvCtx, sess, reinterpret_cast<const std::uint8_t*>(frameInfo.data()), frameInfo.size(),
              reinterpret_cast<const std::uint8_t*>(reply.data()), reply.size(),
              reinterpret_cast<const std::uint8_t*>(wrOpts.data()), wrOpts.size(), &wOp) != kOfsnOk) {
            throw std::runtime_error("sess write 启动失败");
          }
          waitOp(wOp, fnSessWritePoll, "sessWrite");
          if (fnSessWriteTake(wOp) != kOfsnOk) throw std::runtime_error("sess write take 失败");
          fnSessWriteDestroy(wOp);
        }
      } catch (const std::exception& ex) {
        recordErr(std::string("server: ") + ex.what());
      }
    });

    // 客户端并发线程：轮流并发执行 AWS-LC TLS 握手往返与系统 OpenSSL 3.0 / libmariadb 操作
    std::thread tlsClientThread([&] {
      try {
        const std::string epJson = "{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":" + std::to_string(port) + "}";
        const std::string connOpts =
            "{\"alpnProtocols\":null,\"clientCertificateRef\":null,\"clientPrivateKeyRef\":null,"
            "\"enableTls\":true,\"keepAliveMs\":null,\"noDelay\":true,"
            "\"pinnedCertSha256Hex\":null,\"pinnedSpkiSha256Base64\":null,"
            "\"provider\":2,\"rejectPrivateIp\":false,\"sniHostname\":\"localhost\","
            "\"timeoutMs\":5000,\"trustRef\":\"ca\",\"udsPath\":null}";
        for (int i = 0; i < kRounds; ++i) {
          ofsn_tcp_connect_operation_t* cOp = nullptr;
          if (fnTcpConnect(cliCtx, reinterpret_cast<const std::uint8_t*>(epJson.data()), epJson.size(),
              reinterpret_cast<const std::uint8_t*>(connOpts.data()), connOpts.size(), &cOp) != kOfsnOk) {
            throw std::runtime_error("tcp connect 启动失败");
          }
          waitOp(cOp, fnTcpConnPoll, "tcpConnect");
          ofsn_tcp_socket_t* sock = nullptr;
          if (fnTcpConnTake(cOp, &sock) != kOfsnOk || !sock) throw std::runtime_error("tcp take 失败");
          fnTcpConnDestroy(cOp);
          struct SockGuard {
            ofsn_tcp_socket_t* s;
            decltype(fnTcpSockDestroy) d;
            ~SockGuard() noexcept { if (s) d(s); }
          } sockGuard{sock, fnTcpSockDestroy};

          const std::string ping = "ping";
          const std::string rwOpts = "{\"provider\":2,\"timeoutMs\":5000}";
          ofsn_tcp_socket_write_operation_t* wOp = nullptr;
          if (fnTcpWrite(cliCtx, sock, reinterpret_cast<const std::uint8_t*>(ping.data()), ping.size(),
              reinterpret_cast<const std::uint8_t*>(rwOpts.data()), rwOpts.size(), &wOp) != kOfsnOk) {
            throw std::runtime_error("tcp write 启动失败");
          }
          waitOp(wOp, fnTcpWritePoll, "tcpWrite");
          std::uint64_t written = 0;
          if (fnTcpWriteTake(wOp, &written) != kOfsnOk || written != ping.size()) throw std::runtime_error("tcp write take 失败");
          fnTcpWriteDestroy(wOp);

          ofsn_tcp_socket_read_operation_t* rOp = nullptr;
          if (fnTcpRead(cliCtx, sock, 64U, reinterpret_cast<const std::uint8_t*>(rwOpts.data()), rwOpts.size(), &rOp) != kOfsnOk) {
            throw std::runtime_error("tcp read 启动失败");
          }
          waitOp(rOp, fnTcpReadPoll, "tcpRead");
          std::uint8_t rbuf[64]{};
          std::uint64_t rlen = 0;
          if (fnTcpReadTake(rOp, rbuf, sizeof(rbuf), &rlen) != kOfsnOk) throw std::runtime_error("tcp read take 失败");
          fnTcpReadDestroy(rOp);
          if (std::string(reinterpret_cast<const char*>(rbuf), rlen) != "awslc-ok") {
            throw std::runtime_error("AWS-LC TLS 回显数据不一致");
          }
        }
      } catch (const std::exception& ex) {
        recordErr(std::string("awslc-client: ") + ex.what());
      }
    });

    std::vector<std::thread> opensslThreads;
    for (int tid = 0; tid < 2; ++tid) {
      opensslThreads.emplace_back([&] {
        try {
          for (int i = 0; i < 20; ++i) {
            void* sslCtx = fnSslCtxNew(fnTlsClientMethod());
            if (!sslCtx) throw std::runtime_error("OpenSSL SSL_CTX_new 失败");
            void* ssl = fnSslNew(sslCtx);
            if (!ssl) { fnSslCtxFree(sslCtx); throw std::runtime_error("OpenSSL SSL_new 失败"); }
            fnSslFree(ssl);
            fnSslCtxFree(sslCtx);

            void* mdCtx = fnEvpMdCtxNew();
            if (!mdCtx) throw std::runtime_error("OpenSSL EVP_MD_CTX_new 失败");
            unsigned char digest[32]{};
            unsigned int dlen = 0;
            if (fnEvpDigestInit(mdCtx, fnEvpSha256(), nullptr) != 1
                || fnEvpDigestUpdate(mdCtx, "abc", 3) != 1
                || fnEvpDigestFinal(mdCtx, digest, &dlen) != 1 || dlen != 32) {
              fnEvpMdCtxFree(mdCtx);
              throw std::runtime_error("OpenSSL EVP_sha256 计算失败");
            }
            fnEvpMdCtxFree(mdCtx);
            if (digest[0] != 0xba || digest[1] != 0x78) throw std::runtime_error("OpenSSL SHA256 摘要值异常");

            unsigned char rnd[16]{};
            if (fnRandBytes(rnd, sizeof(rnd)) != 1) throw std::runtime_error("OpenSSL RAND_bytes 失败");

            if (libMaria) {
              void* mysql = fnMysqlInit(nullptr);
              if (!mysql) throw std::runtime_error("mysql_init 失败");
              int enforce = 1;
              (void)fnMysqlOptionsv(mysql, 2002 /* MYSQL_OPT_SSL_ENFORCE */, &enforce);
              fnMysqlClose(mysql);
            }
          }
        } catch (const std::exception& ex) {
          recordErr(std::string("openssl3/mariadb: ") + ex.what());
        }
      });
    }

    serverThread.join();
    tlsClientThread.join();
    for (auto& t : opensslThreads) t.join();

    fnListenerDestroy(listener);
    fnDestroyCtx(srvCtx);
    fnTcpDestroyCtx(cliCtx);
    if (libMaria && fnMysqlServerEnd) fnMysqlServerEnd();

    if (failed.load()) throw std::runtime_error(errorMessage);
    std::cout << "LINUX_ELF_TLS_MARIADB_ISOLATION_OK rounds=" << kRounds
              << " mariadb=" << (libMaria ? mariadbSoPath : "absent-host-openssl3-verified") << "\n";
    return 0;
  } catch (const std::exception& ex) {
    std::cerr << ex.what() << "\n";
    return 1;
  }
}
`;

test('Linux ELF nm -D --defined-only 全量符号隔离与 runtime SONAME 检查', {
  skip: process.platform !== 'linux' ? '本门禁仅在 Linux 宿主执行' : false,
  timeout: 120_000,
}, () => {
  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, outputTarget: 'linux-x64' });
  const nativeRoot = resolve(paths.libraries, 'native');
  const libs = listNativeSharedLibraries(nativeRoot);
  assert.ok(libs.length > 0, `未找到任何 libofsl_*.so* 产物：${nativeRoot}`);

  const runtimeLib = libs.find((item) => item.fileName === 'libofsl_network_native_runtime_v1.so.1');
  assert.ok(runtimeLib, `缺少版本化 runtime 动态库 libofsl_network_native_runtime_v1.so.1（${nativeRoot}/network-providers）`);

  const readelfRes = runCommandResult('readelf', ['-d', runtimeLib.fullPath], { cwd: repoRoot, timeout: 15_000 });
  assert.equal(readelfRes.status, 0, `readelf -d 失败:\n${readelfRes.stderr}`);
  assert.match(
    readelfRes.stdout ?? '',
    /\(SONAME\)\s+Library soname:\s+\[libofsl_network_native_runtime_v1\.so\.1\]/u,
    `libofsl_network_native_runtime_v1.so.1 缺少匹配 DT_SONAME:\n${readelfRes.stdout}`,
  );

  // 扫描当前 Network 运行库与本次验收周期（v2.17-v2.19）所有 .so，核验普通单元仅导出 ofsn_* 且绝不泄漏第三方内部符号；
  // 跳过已退役的无主版本旧文件 libofsl_network_native_runtime.so。
  const targetUnits = new Set([
    'compression', 'compression_xz_bzip2', 'config', 'crypto_primitives', 'crypto_symmetric',
    'crypto_asymmetric', 'crypto_stream', 'crypto_gm', 'crypto_pqc', 'crypto_x509',
    'database', 'filesystem_io', 'filesystem_watch', 'filesystem_lock', 'filesystem_acl',
    'id_snowflake', 'platform', 'secret_store', 'app_shell', 'hardware', 'process', 'regexp',
    'network_capability', 'network_dns', 'network_tcp', 'network_udp',
    'network_http', 'network_websocket', 'network_server', 'network_quic',
  ]);
  const scopedLibs = libs.filter((lib) => (
    lib.fileName === 'libofsl_network_native_runtime_v1.so.1'
    || targetUnits.has(lib.dirName)
  ));

  const checkedLibs = [];
  const leaked = [];
  const nonOfsnInUnit = [];

  for (const lib of scopedLibs) {
    if (lib.fileName === 'libofsl_network_native_runtime.so') continue;
    const symbols = parseNmDefinedSymbols(lib.fullPath);
    checkedLibs.push({ file: lib.fullPath, count: symbols.length });
    for (const sym of symbols) {
      if (FORBIDDEN_INTERNAL_SYMBOL_RE.test(sym)) {
        leaked.push(`${lib.fileName}: 泄漏内部符号 ${sym}`);
      }
      const isRuntimeLib = lib.fileName.startsWith('libofsl_network_native_runtime');
      if (!isRuntimeLib && !sym.startsWith('ofsn_')) {
        nonOfsnInUnit.push(`${lib.fileName}: 导出非 ofsn_* 符号 ${sym}`);
      }
    }
  }

  assert.deepEqual(leaked, [], `发现第三方内部符号泄漏：\n${leaked.join('\n')}`);
  assert.deepEqual(nonOfsnInUnit, [], `普通单元 .so 只能导出 ofsn_* 符号：\n${nonOfsnInUnit.join('\n')}`);
  assert.ok(checkedLibs.length >= 10, `已扫描 .so 数量过少 (${checkedLibs.length})，请先完成目标模块 Linux 构建`);
});

test('Linux 同进程并发加载 libofsl_network_native_runtime_v1.so.1 (AWS-LC) 与系统 OpenSSL 3.0 / libmariadb', {
  skip: process.platform !== 'linux' ? '本门禁仅在 Linux 宿主执行' : false,
  timeout: 180_000,
}, (t) => {
  const { paths } = resolveOfslOutputLayoutBinding({ sourceRoot: repoRoot, outputTarget: 'linux-x64' });
  const nativeRoot = resolve(paths.libraries, 'native');
  const runtimeSo = resolve(nativeRoot, 'network-providers', 'libofsl_network_native_runtime_v1.so.1');
  const serverSo = resolve(nativeRoot, 'network_server', 'libofsl_network_server.so');
  const tcpSo = resolve(nativeRoot, 'network_tcp', 'libofsl_network_tcp.so');
  for (const req of [runtimeSo, serverSo, tcpSo]) {
    assert.ok(existsSync(req), `缺少必须的 Linux 动态库：${req}`);
  }
  assert.ok(existsSync('/usr/lib/x86_64-linux-gnu/libssl.so.3'), '缺少系统 OpenSSL 3.0 libssl.so.3');
  assert.ok(existsSync('/usr/lib/x86_64-linux-gnu/libcrypto.so.3'), '缺少系统 OpenSSL 3.0 libcrypto.so.3');

  const workDir = mkdtempSync(join(resolve(repoRoot, 'temp'), 'linux-elf-tls-mariadb-'));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  writeFileSync(join(workDir, 'README.md'), '归属：Linux ELF 同进程 AWS-LC + OpenSSL 3.0 / libmariadb 并发门禁临时目录，结束清理。\n', 'utf8');

  const cppPath = join(workDir, 'isolation_harness.cpp');
  const exePath = join(workDir, 'isolation_harness');
  writeFileSync(cppPath, CPP_ISOLATION_HARNESS, 'utf8');

  const compileRes = runCommandResult(
    'g++',
    ['-std=c++20', '-O2', cppPath, '-ldl', '-lpthread', '-o', exePath],
    { cwd: workDir, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
  );
  assert.equal(compileRes.error, undefined, compileRes.error?.message);
  assert.equal(compileRes.status, 0, `g++ 编译失败:\n${compileRes.stdout}\n${compileRes.stderr}`);

  const pki = generateTestPkiBundle();
  const caPath = join(workDir, 'ca.pem');
  const certPath = join(workDir, 'server-cert.pem');
  const keyPath = join(workDir, 'server-key.pem');
  writeFileSync(caPath, pki.caPem, 'utf8');
  writeFileSync(certPath, pki.serverCertPem, 'utf8');
  writeFileSync(keyPath, pki.serverKeyPem, 'utf8');

  const mariadbSo = findHostMariadbLibrary(nativeRoot);
  const runRes = runCommandResult(
    exePath,
    [runtimeSo, serverSo, tcpSo, caPath, certPath, keyPath, mariadbSo],
    { cwd: workDir, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
  );
  assert.equal(runRes.error, undefined, runRes.error?.message);
  assert.equal(runRes.status, 0, `同进程并发隔离实测失败:\n${runRes.stdout}\n${runRes.stderr}`);
  assert.match(runRes.stdout ?? '', /LINUX_ELF_TLS_MARIADB_ISOLATION_OK/u);
});
