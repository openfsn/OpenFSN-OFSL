// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave2-security-p5-and-seal-222
// 系统原语（HTTP MIME/multipart、CIDR、TLS 重定向、walkDir、Glob、Mmap、Terminal、IPC）与 Plan0049 沙箱越权负测 Native 套件。

#include "ofsn_runtime.h"

#if defined(OFSL_SYS_MODE_PREBUILT_NET_FS)
#include "ofsn_archive.h"
#include "ofsn_filesystem_meta.h"
#include "ofsn_network_http.h"
#include "ofsn_network_tls.h"
#else
#include "ofsn_authority_state.hpp"
#include "ofsn_filesystem_glob.h"
#include "ofsn_filesystem_mmap.h"
#include "ofsn_ipc.h"
#include "ofsn_network_cidr.h"
#include "ofsn_terminal.h"
#endif

#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#if !defined(_WIN32)
#include <cerrno>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace {

namespace fs = std::filesystem;

void check(bool cond, const char* msg) {
  if (!cond) {
    std::fprintf(stderr, "[FAIL] system_primitives_native_suite 断言失败：%s\n", msg);
    std::exit(1);
  }
}

void expectOk(ofsn_status_t st, const char* label) {
  if (st != OFSN_OK) {
    std::fprintf(stderr, "[FAIL] %s 预期 OFSN_OK，实际 %d\n", label, static_cast<int>(st));
    std::exit(1);
  }
}

void expectFail(ofsn_status_t st, const char* label) {
  if (st == OFSN_OK) {
    std::fprintf(stderr, "[FAIL] %s 预期拒绝，实际返回 OFSN_OK\n", label);
    std::exit(1);
  }
}

void expectStatus(ofsn_status_t actual, ofsn_status_t expected, const char* label) {
  if (actual != expected) {
    std::fprintf(
        stderr,
        "[FAIL] %s 状态码不匹配（预期 %d，实际 %d）\n",
        label,
        static_cast<int>(expected),
        static_cast<int>(actual));
    std::exit(1);
  }
}

ofsn_context_t* createLegacyContext(const std::string& scopesJson) {
  ofsn_context_t* ctx = nullptr;
  expectOk(
      ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(scopesJson.data()), scopesJson.size(), &ctx),
      "创建 legacy context");
  check(ctx != nullptr, "legacy context 不得为空");
  return ctx;
}

template <typename Fn>
std::string callStringApi(Fn&& fn, const char* label) {
  std::uint64_t need = 0U;
  expectOk(fn(nullptr, 0U, &need), label);
  std::string out(static_cast<std::size_t>(need), '\0');
  std::uint64_t written = 0U;
  expectOk(fn(reinterpret_cast<std::uint8_t*>(out.data()), out.size(), &written), label);
  out.resize(static_cast<std::size_t>(written));
  return out;
}

template <typename Fn>
std::vector<std::uint8_t> callBytesApi(Fn&& fn, const char* label) {
  std::uint64_t need = 0U;
  expectOk(fn(nullptr, 0U, &need), label);
  std::vector<std::uint8_t> out(static_cast<std::size_t>(need), 0U);
  std::uint64_t written = 0U;
  expectOk(fn(out.data(), out.size(), &written), label);
  out.resize(static_cast<std::size_t>(written));
  return out;
}

#if defined(OFSL_SYS_MODE_PREBUILT_NET_FS)

void testNetworkHttpMimeMultipartAndTlsRedirect(const fs::path& workRoot) {
  // 1. network_http MIME 查表 + 嗅探安全（绝不将 <script> 片段嗅探为 text/html）+ CRLF Content-Type 拒绝
  const std::string pngMime = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_http_mime_extension_resolve("photo.png", 9U, b, c, n);
      },
      "MIME lookup photo.png");
  check(pngMime == "image/png", "photo.png 必须映射为 image/png");

  const std::uint8_t pngMagic[8] = {0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};
  const std::string sniffPng = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_http_mime_bytes_inspect(pngMagic, sizeof(pngMagic), b, c, n);
      },
      "MIME sniff PNG");
  check(sniffPng == "image/png", "PNG 魔数必须嗅探为 image/png");

  const std::string xssSnippet = "<html><script>alert(1)</script></html>";
  const std::string sniffXss = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_http_mime_bytes_inspect(
            reinterpret_cast<const std::uint8_t*>(xssSnippet.data()), xssSnippet.size(), b, c, n);
      },
      "MIME sniff XSS 防护");
  check(sniffXss != "text/html", "严禁将脚本片段嗅探成 text/html");

  std::int32_t validCt = 0;
  expectOk(ofsn_http_mime_content_type_validate("application/json; charset=utf-8", 31U, &validCt), "合法 Content-Type");
  check(validCt == 1, "合法 Content-Type 应返回 true");
  std::int32_t crlfCt = 1;
  const ofsn_status_t crlfSt = ofsn_http_mime_content_type_validate("text/plain\r\nX-Injected: 1", 25U, &crlfCt);
  check(crlfSt != OFSN_OK || crlfCt == 0, "含 CRLF 的 Content-Type 必须被拒绝");

  // 2. 有界 multipart/form-data build + parse 往返与超份拒绝（严格 Canonical JSON 键字典序）
  const std::string partsJson =
      "[{\"bodyBase64\":\"aGVsbG8=\",\"contentType\":\"text/plain\","
      "\"filename\":null,\"headersJson\":\"{}\",\"name\":\"field1\"},"
      "{\"bodyBase64\":\"d29ybGQ=\",\"contentType\":\"application/octet-stream\","
      "\"filename\":\"a.txt\",\"headersJson\":\"{}\",\"name\":\"file1\"}]";
  const std::string boundary = "OfslBoundary2026";
  const auto mpBody = callBytesApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_http_multipart_payload_encode(
            reinterpret_cast<const std::uint8_t*>(partsJson.data()), partsJson.size(),
            boundary.data(), boundary.size(), b, c, n);
      },
      "multipartBuild");
  const std::string parsedMp = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_http_multipart_payload_parse(
            mpBody.data(), mpBody.size(), boundary.data(), boundary.size(), 16U, 65536ULL, b, c, n);
      },
      "multipartParse");
  check(parsedMp.find("aGVsbG8=") != std::string::npos && parsedMp.find("d29ybGQ=") != std::string::npos,
        "multipart 往返必须还原两个 part 载荷");
  std::uint8_t smallBuf[64]{};
  std::uint64_t smallLen = 0U;
  expectFail(
      ofsn_http_multipart_payload_parse(
          mpBody.data(), mpBody.size(), boundary.data(), boundary.size(), 1U, 65536ULL,
          smallBuf, sizeof(smallBuf), &smallLen),
      "超过 maxParts=1 的 multipart 必须拒绝");

  // 3. network_tls validateRedirectTarget（拒 169.254.169.254 / 私有 IP / CRLF，放行公网 HTTPS）
  const std::string emptyCidrs = "[]";
  const std::string customCidrs = "[\"203.0.113.0/24\"]";
  std::int32_t allowed = 0;
  expectOk(
      ofsn_network_tls_redirect_validate(
          "https://93.184.216.34/resource", 30U,
          reinterpret_cast<const std::uint8_t*>(emptyCidrs.data()), emptyCidrs.size(), 0, &allowed),
      "公网 HTTPS 重定向放行");
  check(allowed == 1, "公网 HTTPS 目标应允许");

  for (const char* badUrl : {
           "https://169.254.169.254/latest/meta-data/",
           "https://127.0.0.1/admin",
           "https://10.0.0.1/internal",
           "https://[::ffff:127.0.0.1]/secret",
           "https://93.184.216.34/ok\r\nX-Evil: 1",
           "http://0x7f000001/",
           "http://0x7f.0x00.0x00.0x01/",
           "http://127.0.0.0x1/",
           "http://2130706433/",
           "http://0177.0.0.1/",
       }) {
    std::int32_t ok = 1;
    const ofsn_status_t st = ofsn_network_tls_redirect_validate(
        badUrl, std::strlen(badUrl),
        reinterpret_cast<const std::uint8_t*>(emptyCidrs.data()), emptyCidrs.size(), 0, &ok);
    check(st != OFSN_OK || ok == 0, "恶意/私有/元数据/十六进制与八进制混淆 IP/CRLF 重定向必须拒绝");
  }
  {
    std::int32_t blockedOk = 1;
    const ofsn_status_t st = ofsn_network_tls_redirect_validate(
        "https://203.0.113.9/x", 21U,
        reinterpret_cast<const std::uint8_t*>(customCidrs.data()), customCidrs.size(), 0, &blockedOk);
    check(st != OFSN_OK || blockedOk == 0, "命中 blockedCidrs 的重定向必须拒绝");
  }

  // 4. filesystem_meta walkDir（maxDepth / maxEntries + 不跟随 symlink）
  const fs::path walkRoot = workRoot / "walk_root";
  const fs::path outsideDir = workRoot / "outside_secret";
  fs::create_directories(walkRoot / "lvl1" / "lvl2");
  fs::create_directories(outsideDir);
  {
    std::ofstream(walkRoot / "a.txt") << "a";
    std::ofstream(walkRoot / "lvl1" / "b.txt") << "b";
    std::ofstream(walkRoot / "lvl1" / "lvl2" / "c.txt") << "c";
    std::ofstream(outsideDir / "secret.txt") << "secret";
  }
  std::error_code symEc;
  fs::create_directory_symlink(outsideDir, walkRoot / "sym_escape", symEc);

  ofsn_context_t* fsCtx = createLegacyContext("[\"filesystem.read\"]");
  const std::string walkRootStr = walkRoot.string();
  const std::string walkedDepth1 = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_directory_tree_list(fsCtx, walkRootStr.data(), walkRootStr.size(), 1U, 100U, b, c, n);
      },
      "walkDir maxDepth=1");
  check(walkedDepth1.find("a.txt") != std::string::npos, "walkDir 应包含深度 0 文件 a.txt");
  check(walkedDepth1.find("b.txt") != std::string::npos, "walkDir 应包含深度 1 文件 b.txt");
  check(walkedDepth1.find("c.txt") == std::string::npos, "walkDir maxDepth=1 不得越深进入 lvl2/c.txt");
  check(walkedDepth1.find("secret.txt") == std::string::npos, "walkDir 严禁跟随 symlink 遍历外部 secret.txt");

  const std::string walkedLimit2 = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_directory_tree_list(fsCtx, walkRootStr.data(), walkRootStr.size(), 8U, 2U, b, c, n);
      },
      "walkDir maxEntries=2");
  check(walkedLimit2.size() > 2U, "walkDir maxEntries=2 正常有界截断返回");
  expectOk(ofsn_context_destroy(fsCtx), "销毁 fsCtx");

  // 5. 缺权负测：空权限调用 ofsn_tls_connect 与 ofsn_archive_directory_decode 均必须返回 -9
  ofsn_context_t* emptyCtx = createLegacyContext("[]");
  ofsn_tls_session_t* tlsSess = nullptr;
  const std::string tlsOpt =
      "{\"host\":\"example.com\",\"port\":443,\"serverName\":\"example.com\","
      "\"alpnProtocols\":[],\"caBundlePem\":\"\",\"pinnedSha256List\":[],"
      "\"blockedCidrs\":[],\"allowPrivateIp\":false,\"startTlsBannerPrefix\":\"\",\"timeoutMs\":1000}";
  expectStatus(
      ofsn_tls_connect(emptyCtx, reinterpret_cast<const std::uint8_t*>(tlsOpt.data()), tlsOpt.size(), &tlsSess),
      OFSN_ERR_PERMISSION_DENIED,
      "空权调用 ofsn_tls_connect 必须返回 -9");
  check(tlsSess == nullptr, "拒绝时 tlsSess 保持空");

  const std::string fakeArc = (workRoot / "none.zip").string();
  const std::string fakeDst = (workRoot / "dst").string();
  const std::string arcLim =
      "{\"maxEntryBytes\":\"1024\",\"maxTotalBytes\":\"2048\",\"maxEntries\":4,\"maxInflationRatio\":100}";
  expectStatus(
      ofsn_archive_directory_decode(
          emptyCtx, fakeArc.data(), fakeArc.size(), fakeDst.data(), fakeDst.size(),
          OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP,
          reinterpret_cast<const std::uint8_t*>(arcLim.data()), arcLim.size(),
          smallBuf, sizeof(smallBuf), &smallLen),
      OFSN_ERR_PERMISSION_DENIED,
      "空权调用 ofsn_archive_directory_decode 必须返回 -9");
  expectOk(ofsn_context_destroy(emptyCtx), "销毁 emptyCtx");
}

#else

void testNetworkCidrAndGlob(const fs::path& workRoot) {
  // 1. network_cidr：IPv4 / IPv6 / ::ffff:127.0.0.1 / 6to4(2002::/16) / Teredo(2001::/32) 保留段识别 + BlockList
  const std::string mappedInfo = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_network_cidr_parse("::ffff:127.0.0.1/128", 20U, b, c, n);
      },
      "CIDR parse ::ffff:127.0.0.1/128");
  check(mappedInfo.find("\"isLoopback\":true") != std::string::npos, "::ffff:127.0.0.1 必须识别为 loopback");

  const std::string sixToFourInfo = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_network_cidr_parse("2002:7f00:0001::1/128", 21U, b, c, n);
      },
      "CIDR parse 6to4 2002:7f00:0001::1/128");
  check(sixToFourInfo.find("\"isPrivate\":true") != std::string::npos, "6to4 地址 2002:7f00:0001::1 必须归类为非公网保留段");

  const std::string teredoInfo = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_network_cidr_parse("2001:0000:4136:e378::1/128", 26U, b, c, n);
      },
      "CIDR parse Teredo 2001:0000:4136:e378::1/128");
  check(teredoInfo.find("\"isPrivate\":true") != std::string::npos, "Teredo 地址 2001::/32 必须归类为非公网保留段");

  std::int32_t inNet = 0;
  expectOk(ofsn_network_cidr_address_query("10.0.0.0/8", 10U, "10.20.30.40", 11U, &inNet), "CIDR contains IPv4");
  check(inNet == 1, "10.20.30.40 属于 10.0.0.0/8");

  std::int32_t mappedIn = 0;
  expectOk(ofsn_network_cidr_address_query("127.0.0.0/8", 11U, "::ffff:127.0.0.1", 16U, &mappedIn), "CIDR contains mapped IPv4");
  check(mappedIn == 1, "::ffff:127.0.0.1 必须命中 127.0.0.0/8");

  const std::string rules = "[\"10.0.0.0/8\",\"169.254.0.0/16\",\"fc00::/7\"]";
  std::int32_t blocked = 0;
  expectOk(
      ofsn_network_cidr_block_list_validate(
          reinterpret_cast<const std::uint8_t*>(rules.data()), rules.size(),
          "169.254.169.254", 15U, &blocked),
      "BlockList 拦截 169.254.169.254");
  check(blocked == 1, "BlockList 必须拦截云元数据地址");
  std::int32_t pubBlocked = 1;
  expectOk(
      ofsn_network_cidr_block_list_validate(
          reinterpret_cast<const std::uint8_t*>(rules.data()), rules.size(),
          "93.184.216.34", 13U, &pubBlocked),
      "BlockList 放行公网 IP");
  check(pubBlocked == 0, "BlockList 应放行公网地址");

  // 2. filesystem_glob：指数回溯免疫 + 4097B 超长模式拒绝 + globFilter
  const std::string evilPat = "**/**/**/**/**/**/x";
  const std::string evilPath = "a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/a/y";
  const auto t0 = std::chrono::steady_clock::now();
  std::int32_t matched = 1;
  expectOk(
      ofsn_filesystem_glob_validate(evilPat.data(), evilPat.size(), evilPath.data(), evilPath.size(), 1, &matched),
      "Glob ** 线性匹配");
  const auto elapsedUs = std::chrono::duration_cast<std::chrono::microseconds>(
      std::chrono::steady_clock::now() - t0).count();
  check(matched == 0, "不匹配尾部 x 必须返回 false");
  check(elapsedUs < 50000, "**/**/**/**/**/**/x 必须在微秒/极短毫秒级线性完成");

  const std::string overPat(4097U, 'a');
  std::int32_t overMatch = 0;
  expectStatus(
      ofsn_filesystem_glob_validate(overPat.data(), overPat.size(), "a", 1U, 1, &overMatch),
      OFSN_FILESYSTEM_GLOB_ERR_LIMIT_EXCEEDED,
      "4097B Glob 模式必须返回 LIMIT_EXCEEDED");

  (void)workRoot;
}

void testMmapAndTerminal(const fs::path& workRoot) {
  // 1. filesystem_mmap：常规文件只读映射 / 长度 / 切片 / 越界拒 / 目录拒
  const fs::path mmapFile = workRoot / "sample_mmap.bin";
  {
    std::ofstream ofs(mmapFile, std::ios::binary);
    ofs << "0123456789ABCDEF_OFSL_MMAP_OK";
  }
  ofsn_context_t* mmapCtx = createLegacyContext("[\"filesystem_mmap.read\"]");
  const std::string fileStr = mmapFile.string();
  ofsn_filesystem_mmap_t* mapping = nullptr;
  expectOk(
      ofsn_filesystem_mmap_open(mmapCtx, fileStr.data(), fileStr.size(), 1048576ULL, &mapping),
      "mmapOpenReadOnly 常规文件");
  std::uint64_t len = 0U;
  expectOk(ofsn_filesystem_mmap_length_get(mmapCtx, mapping, &len), "mmapByteLength");
  check(len == 29U, "mmap 文件长度必须为 29");

  const auto slice = callBytesApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_filesystem_mmap_read(mmapCtx, mapping, 10U, 11U, b, c, n);
      },
      "mmapReadSlice");
  check(std::string(reinterpret_cast<const char*>(slice.data()), slice.size()) == "ABCDEF_OFSL",
        "mmap 切片读取内容精确匹配");

  std::uint8_t oob[16]{};
  std::uint64_t oobLen = 0U;
  expectStatus(
      ofsn_filesystem_mmap_read(mmapCtx, mapping, 25U, 16U, oob, sizeof(oob), &oobLen),
      OFSN_FILESYSTEM_MMAP_ERR_INVALID_OFFSET,
      "mmap 越界切片读必须拒止");
  expectOk(ofsn_filesystem_mmap_close(mapping), "mmapClose");

  const std::string dirStr = workRoot.string();
  ofsn_filesystem_mmap_t* dirMap = nullptr;
  expectFail(ofsn_filesystem_mmap_open(mmapCtx, dirStr.data(), dirStr.size(), 1048576ULL, &dirMap), "mmap 必须拒绝目录");

#if !defined(_WIN32)
  // POSIX 命名管道 FIFO 传入 mmapOpenReadOnly 必须凭 O_NONBLOCK 立即拒绝而非永久挂起。
  // 注：WSL 挂载的 Windows DrvFs (/mnt/d) 不支持 mkfifo，遇 EPERM/ENOTSUP 时改在 Linux 原生 /tmp 下建真实 FIFO 实测并立即清理。
  {
    fs::path fifoPath = workRoot / "nonblock_guard.fifo";
    (void)::unlink(fifoPath.c_str());
    int mkRc = ::mkfifo(fifoPath.c_str(), 0600);
    if (mkRc != 0 && (errno == EPERM || errno == ENOTSUP || errno == EOPNOTSUPP || errno == EROFS || errno == EINVAL)) {
      fifoPath = fs::path("/tmp") / ("ofsl_mmap_nonblock_guard_" + std::to_string(static_cast<long>(::getpid())) + ".fifo");
      (void)::unlink(fifoPath.c_str());
      mkRc = ::mkfifo(fifoPath.c_str(), 0600);
    }
    check(mkRc == 0, "创建测试 FIFO 必须成功");
    const std::string fifoStr = fifoPath.string();
    ofsn_filesystem_mmap_t* fifoMap = nullptr;
    const auto tStart = std::chrono::steady_clock::now();
    const ofsn_status_t fifoSt = ofsn_filesystem_mmap_open(
        mmapCtx, fifoStr.data(), fifoStr.size(), 1048576ULL, &fifoMap);
    const auto elapsedMs = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - tStart).count();
    (void)::unlink(fifoPath.c_str());
    expectStatus(fifoSt, OFSN_FILESYSTEM_MMAP_ERR_NOT_REGULAR_FILE, "POSIX FIFO 必须立即返回 NOT_REGULAR_FILE");
    check(fifoMap == nullptr, "FIFO 拒绝后 mmap 句柄必须为空");
    check(elapsedMs < 1000, "POSIX FIFO 拒绝不得挂起（耗时应 < 1000ms）");
  }
#endif

  expectOk(ofsn_filesystem_mmap_owner_cleanup(), "mmapOwnerCleanup");
  expectOk(ofsn_context_destroy(mmapCtx), "销毁 mmapCtx");

  // 2. terminal：sanitizeOutput 剥离 OSC 52（剪贴板劫持）与 OSC 8（超链接欺骗），保留合法 SGR 颜色
  const std::string dirty = "\x1b[32mOK\x1b[0m\x1b]52;c;ZXZpbA==\x07\x1b]8;;https://evil.example\x1b\\click\x1b]8;;\x1b\\";
  const std::string clean = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_terminal_output_normalize(dirty.data(), dirty.size(), b, c, n);
      },
      "terminal sanitizeOutput");
  check(clean.find("\x1b[32mOK\x1b[0m") != std::string::npos, "必须保留合法 SGR 颜色序列");
  check(clean.find("52;c;") == std::string::npos, "必须剥离 OSC 52 剪贴板写入攻击");
  check(clean.find("evil.example") == std::string::npos, "必须剥离 OSC 8 超链接注入");
  check(clean.find("click") != std::string::npos, "必须保留安全可见文本");
}

void testIpcAndHighConcurrency() {
  ofsn_context_t* ipcCtx = createLegacyContext("[\"ipc.pipe.listen\",\"ipc.pipe.connect\",\"ipc.shm.access\"]");
  const std::uint64_t pidSeed = static_cast<std::uint64_t>(
      std::chrono::steady_clock::now().time_since_epoch().count() & 0xFFFFFFULL);
  const std::string epName = "ofsl_acc_ep_" + std::to_string(pidSeed);

  // 1. 命名管道 / UDS 监听 + 防同名抢注 + 对端凭据认证 + 双向收发
  ofsn_ipc_server_t* server = nullptr;
  expectOk(ofsn_ipc_server_listen(ipcCtx, epName.data(), epName.size(), &server), "IPC listen");

  ofsn_ipc_server_t* dupServer = nullptr;
  expectStatus(
      ofsn_ipc_server_listen(ipcCtx, epName.data(), epName.size(), &dupServer),
      OFSN_IPC_ERR_ENDPOINT_EXISTS,
      "防同名抢注必须返回 OFSN_IPC_ERR_ENDPOINT_EXISTS");
  check(dupServer == nullptr, "抢注失败句柄必须为空");

#if !defined(_WIN32)
  // POSIX 强制校验 UDS 文件权限严格为 0600（仅属主读写）。
  {
    const char* xdg = std::getenv("XDG_RUNTIME_DIR");
    const char* tmp = std::getenv("TMPDIR");
    std::string dir;
    struct stat dirSt{};
    if (xdg != nullptr && xdg[0] == '/' && lstat(xdg, &dirSt) == 0 && (dirSt.st_mode & 0077U) == 0U) {
      dir = xdg;
    } else {
      dir = (tmp != nullptr && tmp[0] == '/') ? std::string(tmp) : std::string("/tmp");
      if (!dir.empty() && dir.back() == '/') dir.pop_back();
      dir += "/ofsl-ipc-" + std::to_string(static_cast<unsigned long>(geteuid()));
    }
    const std::string sockPath = dir + "/ofsl-ipc-" + epName + ".sock";
    struct stat st{};
    check(lstat(sockPath.c_str(), &st) == 0, "POSIX UDS socket 文件必须存在");
    check((st.st_mode & 0777U) == 0600U, "POSIX UDS socket 文件权限必须严格为 0600");
  }
#endif

  ofsn_ipc_connection_t* serverConn = nullptr;
  std::thread acceptThread([&]() {
    expectOk(ofsn_ipc_connection_accept(ipcCtx, server, 5000U, &serverConn), "IPC accept");
  });
  ofsn_ipc_connection_t* clientConn = nullptr;
  expectOk(ofsn_ipc_connection_connect(ipcCtx, epName.data(), epName.size(), 5000U, &clientConn), "IPC connect");
  acceptThread.join();
  check(serverConn != nullptr && clientConn != nullptr, "IPC 双端连接句柄非空");

  const std::string peerCreds = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_ipc_peer_credentials_get(ipcCtx, serverConn, b, c, n);
      },
      "IPC getPeerCredentials");
  check(peerCreds.find("\"authenticated\":true") != std::string::npos, "同进程对端认证必须为 authenticated=true");

  const std::string ping = "PING_OFSL_IPC";
  std::uint64_t sent = 0U;
  expectOk(
      ofsn_ipc_message_write(ipcCtx, clientConn, reinterpret_cast<const std::uint8_t*>(ping.data()), ping.size(), &sent),
      "IPC sendMessage");
  check(sent == ping.size(), "IPC 发送字节数精确");
  const auto got = callBytesApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_ipc_message_read(ipcCtx, serverConn, 4096U, 5000U, b, c, n);
      },
      "IPC recvMessage");
  check(std::string(reinterpret_cast<const char*>(got.data()), got.size()) == ping, "IPC 接收消息精确一致");

  expectOk(ofsn_ipc_connection_close(clientConn), "关闭 clientConn");
  expectOk(ofsn_ipc_connection_close(serverConn), "关闭 serverConn");
  expectOk(ofsn_ipc_server_close(server), "关闭 server");

  // 1B. 并发阻塞 acceptConnection(30000ms) 时主线程 closeServer 必须在 < 1500ms 立即唤醒（零 30s 假死）
  {
    const std::string wakeEp = "ofsl_wake_" + std::to_string(pidSeed);
    ofsn_ipc_server_t* ws = nullptr;
    expectOk(ofsn_ipc_server_listen(ipcCtx, wakeEp.data(), wakeEp.size(), &ws), "IPC wake listen");
    std::atomic<ofsn_status_t> st{OFSN_OK};
    std::atomic<bool> started{false};
    ofsn_ipc_connection_t* wc = nullptr;
    const auto t0 = std::chrono::steady_clock::now();
    std::thread th([&]() {
      started.store(true, std::memory_order_release);
      st.store(ofsn_ipc_connection_accept(ipcCtx, ws, 30000U, &wc), std::memory_order_release);
    });
    while (!started.load(std::memory_order_acquire)) std::this_thread::sleep_for(std::chrono::milliseconds(5));
    std::this_thread::sleep_for(std::chrono::milliseconds(80));
    expectOk(ofsn_ipc_server_close(ws), "并发 closeServer");
    th.join();
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    check(st.load(std::memory_order_acquire) != OFSN_OK && wc == nullptr, "被唤醒 accept 须拒绝且句柄空");
    check(ms < 1500, "closeServer 须在 < 1500ms 内唤醒 30000ms 阻塞 accept");
  }
  // 1C. 帧超限失步关闭回归
  {
    const std::string dsEp = "ofsl_ds_" + std::to_string(pidSeed);
    ofsn_ipc_server_t* ds = nullptr;
    expectOk(ofsn_ipc_server_listen(ipcCtx, dsEp.data(), dsEp.size(), &ds), "IPC desync listen");
    ofsn_ipc_connection_t* sc = nullptr;
    ofsn_ipc_connection_t* cc = nullptr;
    std::thread th([&]() { expectOk(ofsn_ipc_connection_accept(ipcCtx, ds, 5000U, &sc), "desync accept"); });
    expectOk(ofsn_ipc_connection_connect(ipcCtx, dsEp.data(), dsEp.size(), 5000U, &cc), "desync connect");
    th.join();
    const std::string big = "TOO_LARGE_FRAME_PAYLOAD";
    std::uint64_t wr = 0U;
    expectOk(ofsn_ipc_message_write(ipcCtx, cc, reinterpret_cast<const std::uint8_t*>(big.data()), big.size(), &wr), "发送超限帧");
    std::uint8_t tb[16]{};
    std::uint64_t tl = 0U;
    expectStatus(ofsn_ipc_message_read(ipcCtx, sc, 4U, 2000U, tb, sizeof(tb), &tl), OFSN_IPC_ERR_LIMIT_EXCEEDED, "超限帧返回 LIMIT_EXCEEDED");
    expectStatus(ofsn_ipc_message_read(ipcCtx, sc, 64U, 500U, tb, sizeof(tb), &tl), OFSN_ERR_NOT_INITIALIZED, "失步关闭后再次读须返回 NOT_INITIALIZED");
    expectOk(ofsn_ipc_connection_close(cc), "关 cc");
    expectOk(ofsn_ipc_connection_close(sc), "关 sc");
    expectOk(ofsn_ipc_server_close(ds), "关 ds");
  }

  // 2. SharedMemory 创建/打开/读写 + 超 64 MiB 拒止
  const std::string shmName = "ofsl_acc_shm_" + std::to_string(pidSeed);
  ofsn_ipc_shm_t* shm1 = nullptr;
  expectOk(ofsn_ipc_shm_create(ipcCtx, shmName.data(), shmName.size(), 4096ULL, &shm1), "Shm create");
  ofsn_ipc_shm_t* shm2 = nullptr;
  expectOk(ofsn_ipc_shm_open(ipcCtx, shmName.data(), shmName.size(), &shm2), "Shm open");
  const std::string shmData = "SHM_DATA_OK_2026";
  std::uint64_t wBytes = 0U;
  expectOk(
      ofsn_ipc_shm_write(ipcCtx, shm1, 64ULL, reinterpret_cast<const std::uint8_t*>(shmData.data()), shmData.size(), &wBytes),
      "Shm write");
  check(wBytes == shmData.size(), "Shm 写入字节数精确");
  const auto rBytes = callBytesApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_ipc_shm_read(ipcCtx, shm2, 64ULL, shmData.size(), b, c, n);
      },
      "Shm read");
  check(std::string(reinterpret_cast<const char*>(rBytes.data()), rBytes.size()) == shmData, "Shm 跨句柄读取一致");

  ofsn_ipc_shm_t* hugeShm = nullptr;
  expectStatus(
      ofsn_ipc_shm_create(ipcCtx, "ofsl_huge_shm", 13U, 64ULL * 1024ULL * 1024ULL + 1ULL, &hugeShm),
      OFSN_IPC_ERR_LIMIT_EXCEEDED,
      "Shm 超 64 MiB 必须返回 LIMIT_EXCEEDED");

  // 3. 高并发竞争压测（8 线程 * 150 = 1,200 次并发读写/开关竞争 0 UAF 无死锁）
  constexpr int kThreads = 8;
  constexpr int kOpsPerThread = 150;
  std::atomic<int> doneOps{0};
  std::vector<std::thread> workers;
  workers.reserve(kThreads);
  for (int t = 0; t < kThreads; ++t) {
    workers.emplace_back([&, t]() {
      std::uint8_t localBuf[32]{};
      for (int i = 0; i < kOpsPerThread; ++i) {
        const std::uint64_t off = static_cast<std::uint64_t>((t * 64) + ((i & 3) * 8));
        const std::uint8_t payload[8] = {
            static_cast<std::uint8_t>(t), static_cast<std::uint8_t>(i & 0xFF), 0x5A, 0xA5, 1, 2, 3, 4};
        std::uint64_t wr = 0U;
        expectOk(ofsn_ipc_shm_write(ipcCtx, shm1, off, payload, sizeof(payload), &wr), "并发 Shm write");
        std::uint64_t rd = 0U;
        expectOk(ofsn_ipc_shm_read(ipcCtx, shm2, off, sizeof(payload), localBuf, sizeof(localBuf), &rd), "并发 Shm read");
        check(rd == sizeof(payload), "并发 Shm read 长度必须为 8");
        doneOps.fetch_add(1, std::memory_order_relaxed);
      }
    });
  }
  for (auto& w : workers) w.join();
  check(doneOps.load() == kThreads * kOpsPerThread, "1200 次并发 IPC Shm 操作必须全部无 UAF 完成");

  expectOk(ofsn_ipc_shm_close(shm2), "关闭 shm2");
  expectOk(ofsn_ipc_shm_close(shm1), "关闭 shm1");
  expectOk(ofsn_ipc_owner_cleanup(), "ipcOwnerCleanup");
  expectOk(ofsn_context_destroy(ipcCtx), "销毁 ipcCtx");
}

// 复用 hardware_plan0049_authority_suite.cpp 同款 Managed MiniApp Guest 夹具，校验底层物理拦截越权 (-9)。
void testPlan0049ManagedGuestSandboxBlock(const fs::path& workRoot) {
  using ofsl::runtime::ActiveToken;
  using ofsl::runtime::AuthorityState;
  using ofsl::runtime::TokenKind;
  using ofsl::runtime::authorityRegistry;
  using ofsl::runtime::freshToken;
  using ofsl::runtime::publishToken;
  using ofsl::runtime::policy::Definition;
  using ofsl::runtime::policy::FileSelector;
  using ofsl::runtime::policy::ManagedState;
  using ofsl::runtime::policy::Snapshot;
  using ofsl::runtime::policy::quote;
  using ofsl::runtime::policy::wallMs;

  using Token = std::array<std::uint8_t, 32U>;
  const std::string kEpoch = "11111111-1111-1111-1111-111111111111";
  const std::string kManager = "22222222-2222-2222-2222-222222222222";
  const std::string kGroupId = "33333333-3333-3333-3333-333333333333";
  const std::string kBindingId = "44444444-4444-4444-4444-444444444444";
  const std::string kCandidateId = "66666666-6666-6666-6666-666666666666";
  const std::string kUri = "datafile://root/a";

  Token authority{};
  Token owner{};
  auto state = std::make_shared<AuthorityState>();
  state->managed = std::make_shared<ManagedState>();
  auto& m = *state->managed;
  m.targetId = "target";
  m.runtimeDomainId = "fixture-sys-guest-domain";
  m.policyEpoch = kEpoch;
  m.managerEpoch = kManager;
  m.compatibilityId = "fixture-sys-catalog";
  m.trustedTime = true;
  m.limits.policyPublicationsPerSecond = 10U;
  m.limits.policyPublicationBurst = 4U;
  for (const char* act : {
           "filesystem.read", "ipc.pipe.listen", "ipc.pipe.connect", "ipc.shm.access",
           "filesystem_mmap.read", "terminal.write", "archive.filesystem.read",
           "archive.filesystem.write", "network.tls.connect"}) {
    m.definitions.emplace(act, Definition{"filesystem_io", "", false, true});
  }
  m.roots.push_back(FileSelector{"filesystem", "root", "datafile://root", true});
  auto initial = std::make_shared<Snapshot>();
  initial->targetId = m.targetId;
  initial->policyEpoch = kEpoch;
  initial->revision = 1U;
  initial->compatibilityId = m.compatibilityId;
  m.snapshot = initial;

  {
    std::lock_guard lock(authorityRegistry().mutex);
    auto& registry = authorityRegistry();
    state->instance = registry.nextIdentity++;
    expectOk(freshToken(&state->token), "fresh authority token");
    registry.tokens.emplace(state->token, ActiveToken{TokenKind::Authority, state, {}, {}, {}});
    std::uint64_t n = 0U;
    publishToken(state->token, authority.data(), &n);
  }

  const auto now = wallMs();
  const std::string principalSession =
      "{\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"miniapp-guest\","
      "\"subjectId\":\"guest-sub\",\"tenantId\":null,\"sessionId\":\"session\","
      "\"authenticatedAtMs\":" + quote(std::to_string(now - 100U))
      + ",\"validUntilMs\":" + quote(std::to_string(now + 3500000U)) + "}";
  const std::string ownerInput =
      "{\"schemaVersion\":\"1\",\"principal\":" + principalSession
      + ",\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"4\"}";
  std::uint64_t ownerLen = 0U;
  expectOk(
      ofsn_resource_owner_create_managed_v1(
          authority.data(), 32U,
          reinterpret_cast<const std::uint8_t*>(ownerInput.data()), ownerInput.size(),
          owner.data(), 32U, &ownerLen),
      "创建 managed guest owner");

  const std::string principalMatch =
      "{\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"miniapp-guest\","
      "\"subjectId\":\"guest-sub\",\"tenantId\":null,\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}}";
  const std::string allActions =
      "[\"archive.filesystem.read\",\"archive.filesystem.write\",\"filesystem.read\","
      "\"filesystem_mmap.read\",\"ipc.pipe.connect\",\"ipc.pipe.listen\",\"ipc.shm.access\","
      "\"network.tls.connect\",\"terminal.write\"]";
  const std::string binding =
      "{\"id\":" + quote(kBindingId) + ",\"revision\":\"1\",\"principal\":" + principalMatch
      + ",\"groupId\":" + quote(kGroupId)
      + ",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\","
      "\"uri\":" + quote(kUri) + ",\"scopeKind\":\"subtree\"},\"effect\":\"allow\","
      "\"validUntilMs\":" + quote(std::to_string(now + 3500000U)) + "}";
  const std::string snap =
      "{\"schemaVersion\":\"1\",\"targetId\":\"target\",\"policyEpoch\":" + quote(kEpoch)
      + ",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\"fixture-sys-catalog\"},"
      "\"groups\":[{\"id\":" + quote(kGroupId)
      + ",\"revision\":\"1\",\"displayName\":\"越权测试组\",\"description\":\"\",\"actions\":" + allActions
      + "}],\"bindings\":[" + binding + "],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
  const std::string pub =
      "{\"schemaVersion\":\"1\",\"targetId\":\"target\",\"policyEpoch\":" + quote(kEpoch)
      + ",\"managerEpoch\":" + quote(kManager) + ",\"candidateId\":" + quote(kCandidateId)
      + ",\"operationId\":" + quote(kManager + ":1")
      + ",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snap + "}";
  std::array<std::uint8_t, 4096U> pubOut{};
  std::uint64_t pubLen = 0U;
  expectOk(
      ofsn_policy_publish_v1(
          authority.data(), 32U,
          reinterpret_cast<const std::uint8_t*>(pub.data()), pub.size(),
          pubOut.data(), pubOut.size(), &pubLen),
      "发布 managed 策略快照");

  Token grant{};
  std::uint64_t grantLen = 0U;
  std::uint64_t generation = 0U;
  expectOk(
      ofsn_grant_issue_v1(
          authority.data(), 32U, owner.data(), 32U,
          kUri.data(), kUri.size(), OFSN_GRANT_SCOPE_EXACT,
          reinterpret_cast<const std::uint8_t*>(allActions.data()), allActions.size(),
          now + 300000U, grant.data(), 32U, &grantLen, &generation),
      "签发 managed guest grant");

  ofsn_context_t* guestCtx = nullptr;
  expectOk(
      ofsn_verified_context_bind_v1(authority.data(), 32U, owner.data(), 32U, grant.data(), 32U, generation, &guestCtx),
      "绑定 managed guest context");

  // 确认其属于 MANAGED_R1 路由并被 LEGACY_LITERAL 路由物理阻断
  expectOk(ofsn_context_check_authorization_route_v1(guestCtx, OFSN_AUTHORIZATION_ROUTE_MANAGED_R1), "guest 为 MANAGED_R1");
  expectStatus(
      ofsn_context_check_authorization_route_v1(guestCtx, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL),
      OFSN_ERR_PERMISSION_DENIED,
      "guest 严禁通过 LEGACY_LITERAL 路由");

  // 即使策略企图授予敏感动作，底层 C API 胶水必须全部物理拒绝并返回 -9
  ofsn_ipc_server_t* s = nullptr;
  expectStatus(ofsn_ipc_server_listen(guestCtx, "guest_ep", 8U, &s), OFSN_ERR_PERMISSION_DENIED, "guest ipc.listenEndpoint -> -9");
  ofsn_ipc_connection_t* c = nullptr;
  expectStatus(ofsn_ipc_connection_connect(guestCtx, "guest_ep", 8U, 50U, &c), OFSN_ERR_PERMISSION_DENIED, "guest ipc.connectEndpoint -> -9");
  ofsn_ipc_shm_t* shm = nullptr;
  expectStatus(ofsn_ipc_shm_create(guestCtx, "guest_shm", 9U, 4096U, &shm), OFSN_ERR_PERMISSION_DENIED, "guest ipc.shmCreate -> -9");

  const std::string mmapPath = (workRoot / "sample_mmap.bin").string();
  ofsn_filesystem_mmap_t* mm = nullptr;
  expectStatus(
      ofsn_filesystem_mmap_open(guestCtx, mmapPath.data(), mmapPath.size(), 4096U, &mm),
      OFSN_ERR_PERMISSION_DENIED,
      "guest filesystem_mmap.open -> -9");

  std::uint64_t written = 0U;
  expectStatus(
      ofsn_terminal_output_write(guestCtx, "hi", 2U, &written),
      OFSN_ERR_PERMISSION_DENIED,
      "guest terminal.writeSanitized -> -9");

  expectOk(ofsn_verified_context_destroy_v1(owner.data(), 32U, &guestCtx), "销毁 guestCtx");
  expectOk(ofsn_host_authority_shutdown_v1(authority.data(), 32U), "关闭 authority");
}

#endif

}  // namespace

int main(int argc, char** argv) {
  check(argc >= 2, "必须传入临时工作目录");
  const fs::path workRoot(argv[1]);
  fs::create_directories(workRoot);

#if defined(OFSL_SYS_MODE_PREBUILT_NET_FS)
  testNetworkHttpMimeMultipartAndTlsRedirect(workRoot);
  std::puts("SYSTEM_PRIMITIVES_PREBUILT_NET_FS_OK");
#else
  testNetworkCidrAndGlob(workRoot);
  testMmapAndTerminal(workRoot);
  testIpcAndHighConcurrency();
  testPlan0049ManagedGuestSandboxBlock(workRoot);
  std::puts("SYSTEM_PRIMITIVES_CORE_IPC_SANDBOX_OK concurrent_ops=1200");
#endif
  return 0;
}
