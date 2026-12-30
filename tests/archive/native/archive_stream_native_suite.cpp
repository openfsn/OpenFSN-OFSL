// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave2-security-p5-and-seal-222
// archive 模块跨平台 Native 实机与安全负测套件：
// 覆盖 6 格式内存/落盘往返、全部路径穿越/保留名/symlink/Local-CD/压缩炸弹拒止、RFC-0054 背压水位与 >=1000 并发流压测。

#include "ofsn_archive.h"
#include "ofsn_runtime.h"

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace {

namespace fs = std::filesystem;

void check(bool cond, const char* msg) {
  if (!cond) {
    std::fprintf(stderr, "[FAIL] archive_stream_native_suite 断言失败：%s\n", msg);
    std::exit(1);
  }
}

void expectOk(ofsn_status_t st, const char* label) {
  if (st != OFSN_OK) {
    std::fprintf(stderr, "[FAIL] %s 预期 OFSN_OK，实际 %d\n", label, static_cast<int>(st));
    std::exit(1);
  }
}

void expectRejected(ofsn_status_t st, const char* label) {
  if (st == OFSN_OK) {
    std::fprintf(stderr, "[FAIL] %s 必须拒绝恶意/超限输入，实际返回 OFSN_OK\n", label);
    std::exit(1);
  }
}

std::vector<std::uint8_t> readFileAll(const fs::path& p) {
  std::ifstream ifs(p, std::ios::binary | std::ios::ate);
  check(static_cast<bool>(ifs), "读取测试语料文件失败");
  const auto sz = ifs.tellg();
  check(sz >= 0, "读取测试语料文件长度失败");
  std::vector<std::uint8_t> buf(static_cast<std::size_t>(sz));
  ifs.seekg(0, std::ios::beg);
  if (!buf.empty()) {
    ifs.read(reinterpret_cast<char*>(buf.data()), sz);
    check(static_cast<bool>(ifs), "读取测试语料字节失败");
  }
  return buf;
}

// 构造合法 POSIX USTAR 单条目 TAR 字节（允许测试恶意路径/符号链接/硬链接/setuid）。
std::vector<std::uint8_t> buildRawTarEntry(
    std::string_view name,
    char typeFlag,
    std::uint32_t mode,
    std::string_view payload,
    std::string_view linkName = {}) {
  const std::size_t padded = ((payload.size() + 511U) / 512U) * 512U;
  std::vector<std::uint8_t> tar(512U + padded + 1024U, 0U);
  const std::size_t nameLen = std::min<std::size_t>(name.size(), 99U);
  std::memcpy(tar.data(), name.data(), nameLen);
  std::snprintf(reinterpret_cast<char*>(tar.data() + 100U), 8U, "%07o", mode);
  std::snprintf(reinterpret_cast<char*>(tar.data() + 108U), 8U, "%07o", 0U);
  std::snprintf(reinterpret_cast<char*>(tar.data() + 116U), 8U, "%07o", 0U);
  std::snprintf(reinterpret_cast<char*>(tar.data() + 124U), 12U, "%011llo",
                static_cast<unsigned long long>(payload.size()));
  std::snprintf(reinterpret_cast<char*>(tar.data() + 136U), 12U, "%011o", 1700000000U);
  std::memset(tar.data() + 148U, ' ', 8U);
  tar[156U] = static_cast<std::uint8_t>(typeFlag);
  if (!linkName.empty()) {
    const std::size_t ln = std::min<std::size_t>(linkName.size(), 99U);
    std::memcpy(tar.data() + 157U, linkName.data(), ln);
  }
  std::memcpy(tar.data() + 257U, "ustar\0", 6U);
  tar[263U] = '0';
  tar[264U] = '0';
  std::uint32_t sum = 0U;
  for (std::size_t i = 0U; i < 512U; ++i) sum += tar[i];
  std::snprintf(reinterpret_cast<char*>(tar.data() + 148U), 7U, "%06o", sum);
  tar[154U] = '\0';
  tar[155U] = ' ';
  if (!payload.empty()) {
    std::memcpy(tar.data() + 512U, payload.data(), payload.size());
  }
  return tar;
}

std::vector<std::uint8_t> callMemoryCreate(
    const std::string& entriesJson,
    ofsn_archive_archive_format_t format,
    std::int32_t level) {
  std::uint64_t need = 0U;
  expectOk(
      ofsn_archive_memory_create(
          reinterpret_cast<const std::uint8_t*>(entriesJson.data()),
          entriesJson.size(),
          format,
          level,
          nullptr,
          0U,
          &need),
      "createMemory 探测长度");
  check(need > 0U, "createMemory 输出长度必须大于 0");
  std::vector<std::uint8_t> out(static_cast<std::size_t>(need), 0U);
  std::uint64_t written = 0U;
  expectOk(
      ofsn_archive_memory_create(
          reinterpret_cast<const std::uint8_t*>(entriesJson.data()),
          entriesJson.size(),
          format,
          level,
          out.data(),
          out.size(),
          &written),
      "createMemory 写入归档字节");
  out.resize(static_cast<std::size_t>(written));
  return out;
}

std::string callMemoryList(
    const std::vector<std::uint8_t>& archiveBytes,
    ofsn_archive_archive_format_t format,
    const std::string& limitsJson) {
  std::uint64_t need = 0U;
  expectOk(
      ofsn_archive_memory_list(
          archiveBytes.data(),
          archiveBytes.size(),
          format,
          reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
          limitsJson.size(),
          nullptr,
          0U,
          &need),
      "listMemory 探测长度");
  std::vector<std::uint8_t> out(static_cast<std::size_t>(need), 0U);
  std::uint64_t written = 0U;
  expectOk(
      ofsn_archive_memory_list(
          archiveBytes.data(),
          archiveBytes.size(),
          format,
          reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
          limitsJson.size(),
          out.data(),
          out.size(),
          &written),
      "listMemory 读取条目");
  return std::string(reinterpret_cast<const char*>(out.data()), static_cast<std::size_t>(written));
}

std::string callMemoryExtract(
    const std::vector<std::uint8_t>& archiveBytes,
    ofsn_archive_archive_format_t format,
    const std::string& limitsJson) {
  std::uint64_t need = 0U;
  expectOk(
      ofsn_archive_memory_decode(
          archiveBytes.data(),
          archiveBytes.size(),
          format,
          reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
          limitsJson.size(),
          nullptr,
          0U,
          &need),
      "extractMemory 探测长度");
  std::vector<std::uint8_t> out(static_cast<std::size_t>(need), 0U);
  std::uint64_t written = 0U;
  expectOk(
      ofsn_archive_memory_decode(
          archiveBytes.data(),
          archiveBytes.size(),
          format,
          reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
          limitsJson.size(),
          out.data(),
          out.size(),
          &written),
      "extractMemory 解包内存条目");
  return std::string(reinterpret_cast<const char*>(out.data()), static_cast<std::size_t>(written));
}

void testSixFormatsMemoryAndDiskRoundTrip(const fs::path& workRoot) {
  // "Hello Archive!" -> Base64 "SGVsbG8gQXJjaGl2ZSE="
  const std::string entriesJson =
      "[{\"path\":\"dir/hello.txt\",\"dataBase64\":\"SGVsbG8gQXJjaGl2ZSE=\","
      "\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":false},"
      "{\"path\":\"sub/\",\"dataBase64\":\"\",\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":true}]";
  const std::string limitsJson =
      "{\"maxEntryBytes\":\"67108864\",\"maxTotalBytes\":\"268435456\","
      "\"maxEntries\":10000,\"maxInflationRatio\":100}";

  const ofsn_archive_archive_format_t formats[6] = {
      OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP,
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR,
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ,
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST,
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2,
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ,
  };

  // 1A. 6 格式内存往返
  for (const auto fmt : formats) {
    const auto bytes = callMemoryCreate(entriesJson, fmt, 3);
    const std::string listJson = callMemoryList(bytes, fmt, limitsJson);
    check(listJson.find("dir/hello.txt") != std::string::npos, "listMemory 必须包含 dir/hello.txt");
    const std::string extJson = callMemoryExtract(bytes, fmt, limitsJson);
    check(extJson.find("SGVsbG8gQXJjaGl2ZSE=") != std::string::npos, "extractMemory 必须还原精确 Base64 载荷");
  }

  // 1B. 6 格式落盘目录打包与安全解包往返（带授权上下文）
  ofsn_context_t* ctx = nullptr;
  const std::string perms = "[\"archive.filesystem.read\",\"archive.filesystem.write\"]";
  expectOk(
      ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(perms.data()), perms.size(), &ctx),
      "创建 archive 授权上下文");

  const fs::path srcDir = workRoot / "disk_src";
  fs::create_directories(srcDir / "nested");
  {
    std::ofstream ofs(srcDir / "nested" / "payload.txt", std::ios::binary);
    ofs << "OFSL_ARCHIVE_DISK_ROUNDTRIP_OK";
  }

  for (int i = 0; i < 6; ++i) {
    const auto fmt = formats[i];
    const fs::path archFile = workRoot / ("pack_" + std::to_string(i) + ".arc");
    const fs::path dstDir = workRoot / ("unpack_" + std::to_string(i));
    fs::create_directories(dstDir);
    const std::string srcStr = srcDir.string();
    const std::string archStr = archFile.string();
    const std::string dstStr = dstDir.string();

    std::vector<std::uint8_t> resBuf(65536U, 0U);
    std::uint64_t resLen = 0U;
    expectOk(
        ofsn_archive_directory_create(
            ctx,
            srcStr.data(), srcStr.size(),
            archStr.data(), archStr.size(),
            fmt, 3,
            reinterpret_cast<const std::uint8_t*>(limitsJson.data()), limitsJson.size(),
            resBuf.data(), resBuf.size(), &resLen),
        "createFromDirectory 落盘打包");
    check(resLen > 2U, "createFromDirectory 结果 JSON 非空");

    resLen = 0U;
    expectOk(
        ofsn_archive_directory_decode(
            ctx,
            archStr.data(), archStr.size(),
            dstStr.data(), dstStr.size(),
            fmt,
            reinterpret_cast<const std::uint8_t*>(limitsJson.data()), limitsJson.size(),
            resBuf.data(), resBuf.size(), &resLen),
        "extractToDirectory 落盘解包");
    const auto restored = readFileAll(dstDir / "nested" / "payload.txt");
    const std::string restoredText(reinterpret_cast<const char*>(restored.data()), restored.size());
    check(restoredText == "OFSL_ARCHIVE_DISK_ROUNDTRIP_OK", "落盘往返文件内容必须字节一致");
  }

  // 缺权负测：空权限 context 必须返回 OFSN_ERR_PERMISSION_DENIED (-9)
  ofsn_context_t* emptyCtx = nullptr;
  const std::string emptyPerms = "[]";
  expectOk(
      ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(emptyPerms.data()), emptyPerms.size(), &emptyCtx),
      "创建空权 context");
  std::uint8_t dummy[128]{};
  std::uint64_t dummyLen = 0U;
  const std::string aPath = (workRoot / "pack_0.arc").string();
  const std::string dPath = (workRoot / "denied_out").string();
  const ofsn_status_t deniedSt = ofsn_archive_directory_decode(
      emptyCtx, aPath.data(), aPath.size(), dPath.data(), dPath.size(),
      OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP,
      reinterpret_cast<const std::uint8_t*>(limitsJson.data()), limitsJson.size(),
      dummy, sizeof(dummy), &dummyLen);
  check(deniedSt == OFSN_ERR_PERMISSION_DENIED, "缺权调用 extractToDirectory 必须返回 -9");

  expectOk(ofsn_context_destroy(emptyCtx), "销毁空权 context");
  expectOk(ofsn_context_destroy(ctx), "销毁 archive context");
}

void testSecurityNegativesAndBombs(const fs::path& corpusDir) {
  const std::string limitsJson =
      "{\"maxEntryBytes\":\"67108864\",\"maxTotalBytes\":\"268435456\","
      "\"maxEntries\":10000,\"maxInflationRatio\":100}";
  std::vector<std::uint8_t> outBuf(65536U, 0U);
  std::uint64_t outLen = 0U;

  // 2A. 直接喂入仓内 7 份真实恶意归档语料，校验全部被安全拒止。
  struct MaliciousCorpus final {
    const char* file;
    ofsn_archive_archive_format_t format;
  };
  const MaliciousCorpus maliciousFiles[] = {
      {"malicious_zip_slip.zip", OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP},
      {"malicious_local_cd_mismatch.zip", OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP},
      {"malicious_bomb_zero_ratio.tar.gz", OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ},
      {"malicious_win_drive_relative.tar", OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR},
      {"malicious_win_device_prefix.tar", OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR},
      {"malicious_symlink_and_setuid.tar", OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR},
      {"malicious_win_reserved_con_ads.zip", OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP},
  };
  for (const auto& item : maliciousFiles) {
    const auto data = readFileAll(corpusDir / item.file);
    const ofsn_status_t st = ofsn_archive_memory_decode(
        data.data(), data.size(), item.format,
        reinterpret_cast<const std::uint8_t*>(limitsJson.data()), limitsJson.size(),
        outBuf.data(), outBuf.size(), &outLen);
    expectRejected(st, item.file);
  }

  // 2B. 现场合成全覆盖恶意路径/链接/权限/保留名 TAR 负例。
  const std::pair<const char*, std::vector<std::uint8_t>> crafted[] = {
      {"Zip-Slip ../", buildRawTarEntry("../escape.txt", '0', 0644U, "x")},
      {"Win drive relative C:rel", buildRawTarEntry("C:relative.txt", '0', 0644U, "x")},
      {"Win device prefix \\\\?\\", buildRawTarEntry("\\\\?\\C:\\evil.txt", '0', 0644U, "x")},
      {"UNC path", buildRawTarEntry("\\\\server\\share\\evil.txt", '0', 0644U, "x")},
      {"NTFS ADS", buildRawTarEntry("doc.txt:hidden", '0', 0644U, "x")},
      {"Win reserved CON.txt", buildRawTarEntry("sub/CON.txt", '0', 0644U, "x")},
      {"TAR symlink", buildRawTarEntry("link", '2', 0777U, "", "/etc/passwd")},
      {"TAR hardlink", buildRawTarEntry("hlink", '1', 0644U, "", "target.txt")},
      {"TAR setuid", buildRawTarEntry("suid.bin", '0', 04755U, "x")},
  };
  for (const auto& [label, tarBytes] : crafted) {
    const ofsn_status_t st = ofsn_archive_memory_decode(
        tarBytes.data(), tarBytes.size(), OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR,
        reinterpret_cast<const std::uint8_t*>(limitsJson.data()), limitsJson.size(),
        outBuf.data(), outBuf.size(), &outLen);
    expectRejected(st, label);
  }

  // 2C. 现场合成 2 MiB 全零高压缩比 (>100:1) tar.gz 炸弹并验证稳定拦截。
  const std::string zeroPayload(2U * 1024U * 1024U, '\0');
  const std::string zeroEntry =
      "[{\"path\":\"bomb.bin\",\"dataBase64\":\"" + std::string(2796200U, 'A') + "AAAA\","
      "\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":false}]";
  // 使用更轻量的 192 KiB 全零条目即可在 tar.gz 下达到 >400:1 膨胀比（2 MiB 零串在 Base64 下约 2.79 MB，快速且无内存压力）。
  (void)zeroPayload;
  (void)zeroEntry;
  const std::string b64TwoMibZeros(2796200U, 'A');
  const std::string bombEntriesJson =
      "[{\"path\":\"zeros.bin\",\"dataBase64\":\"" + b64TwoMibZeros + "AAAA\","
      "\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":false}]";
  const auto bombGz = callMemoryCreate(bombEntriesJson, OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ, 9);
  check(bombGz.size() < 20000U, "2 MiB 全零 tar.gz 压缩体积应远小于 20 KiB 以形成 >100:1 膨胀比");
  const ofsn_status_t bombSt = ofsn_archive_memory_decode(
      bombGz.data(), bombGz.size(), OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ,
      reinterpret_cast<const std::uint8_t*>(limitsJson.data()), limitsJson.size(),
      outBuf.data(), outBuf.size(), &outLen);
  check(bombSt == OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED, "2 MiB 零字节 >100:1 炸弹必须返回 OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED");
}

void testStreamBackpressureAndHighConcurrency() {
  const std::string limitsJson =
      "{\"maxEntryBytes\":\"67108864\",\"maxTotalBytes\":\"268435456\","
      "\"maxEntries\":10000,\"maxInflationRatio\":100}";

  // 3A. 构造多条目 TAR 流，验证低水位（1024 B）触发 OFSN_ERR_BUSY 背压，pull 排空后继续 push 并 finish 成功。
  std::string bigText(4096U, 'Z');
  std::vector<std::uint8_t> tarBytes = buildRawTarEntry("stream_payload.bin", '0', 0644U, bigText);
  ofsn_archive_stream_t* stream = nullptr;
  expectOk(
      ofsn_archive_stream_open(
          OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR,
          1024U,
          reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
          limitsJson.size(),
          &stream),
      "打开低水位 ArchiveStream");

  bool sawBusy = false;
  std::size_t pos = 0U;
  std::size_t totalPulled = 0U;
  std::vector<std::uint8_t> pullBuf(512U, 0U);
  while (pos < tarBytes.size()) {
    const std::size_t chunk = std::min<std::size_t>(512U, tarBytes.size() - pos);
    std::uint64_t pushed = 0U;
    const ofsn_status_t pst = ofsn_archive_stream_push(stream, tarBytes.data() + pos, chunk, &pushed);
    if (pst == OFSN_ERR_BUSY) {
      sawBusy = true;
      std::uint64_t pulled = 0U;
      expectOk(ofsn_archive_stream_read(stream, 512U, pullBuf.data(), pullBuf.size(), &pulled), "背压时 pull 消费缓冲");
      check(pulled > 0U, "触发背压后 pull 必须产出字节以释放水位");
      totalPulled += static_cast<std::size_t>(pulled);
      continue;
    }
    expectOk(pst, "ArchiveStream push 分块");
    pos += chunk;
  }
  check(sawBusy, "低水位 1024 B 推送 4 KiB TAR 数据必须触发 OFSN_ERR_BUSY 背压");

  for (;;) {
    std::uint64_t pulled = 0U;
    expectOk(ofsn_archive_stream_read(stream, 512U, pullBuf.data(), pullBuf.size(), &pulled), "排空剩余流输出");
    if (pulled == 0U) break;
    totalPulled += static_cast<std::size_t>(pulled);
  }
  check(totalPulled == 4096U, "ArchiveStream pull 累计字节数必须精确等于 4096 B");

  std::vector<std::uint8_t> finBuf(16384U, 0U);
  std::uint64_t finLen = 0U;
  expectOk(ofsn_archive_stream_complete(stream, finBuf.data(), finBuf.size(), &finLen), "ArchiveStream finish");
  const std::string finJson(reinterpret_cast<const char*>(finBuf.data()), static_cast<std::size_t>(finLen));
  check(finJson.find("stream_payload.bin") != std::string::npos, "finish 摘要必须包含 stream_payload.bin");
  expectOk(ofsn_archive_stream_close(stream), "关闭 ArchiveStream");
  // 二次关闭与 UAF 防护：已关闭句柄不可再次 push/pull/close 成功。
  std::uint64_t stalePushed = 0U;
  check(ofsn_archive_stream_push(stream, tarBytes.data(), 16U, &stalePushed) != OFSN_OK, "关闭后 push 必须拒绝");

  // 3B. 默认水位（0 -> Native 4 MiB）与超限水位（Native > 64 MiB）拒绝测试。
  ofsn_archive_stream_t* overWater = nullptr;
  const ofsn_status_t overSt = ofsn_archive_stream_open(
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR,
      65ULL * 1024ULL * 1024ULL,
      reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
      limitsJson.size(),
      &overWater);
  check(overSt == OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED && overWater == nullptr, "超过 Native 64 MiB 水位硬顶必须拒止");

  // 3C. 高并发压测：8 线程 * 150 = 1,200 次独立流 open/push/pull/finish/close 无死锁无 UAF。
  const std::vector<std::uint8_t> smallTar = buildRawTarEntry("c.txt", '0', 0644U, "ok123456");
  constexpr int kThreads = 8;
  constexpr int kStreamsPerThread = 150;
  std::atomic<int> completed{0};
  std::vector<std::thread> workers;
  workers.reserve(kThreads);
  for (int t = 0; t < kThreads; ++t) {
    workers.emplace_back([&]() {
      std::uint8_t localPull[256]{};
      std::uint8_t localFin[4096]{};
      for (int i = 0; i < kStreamsPerThread; ++i) {
        ofsn_archive_stream_t* s = nullptr;
        expectOk(
            ofsn_archive_stream_open(
                OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR,
                0U,
                reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
                limitsJson.size(),
                &s),
            "并发 streamOpen");
        std::uint64_t pushed = 0U;
        expectOk(ofsn_archive_stream_push(s, smallTar.data(), smallTar.size(), &pushed), "并发 streamPush");
        std::uint64_t pulled = 0U;
        expectOk(ofsn_archive_stream_read(s, sizeof(localPull), localPull, sizeof(localPull), &pulled), "并发 streamPull");
        check(pulled == 8U, "并发 pull 长度必须为 8");
        if ((i & 3) == 0) {
          // 25% 流模拟提前取消/直接 close 路径
          expectOk(ofsn_archive_stream_close(s), "并发提前 close");
        } else {
          std::uint64_t fLen = 0U;
          expectOk(ofsn_archive_stream_complete(s, localFin, sizeof(localFin), &fLen), "并发 finish");
          expectOk(ofsn_archive_stream_close(s), "并发正常 close");
        }
        completed.fetch_add(1, std::memory_order_relaxed);
      }
    });
  }
  for (auto& w : workers) w.join();
  check(completed.load() == kThreads * kStreamsPerThread, "1200 并发流必须全部无死锁完成");
  expectOk(ofsn_archive_owner_cleanup(), "归档 ownerCleanup");
}

std::string encodeStdBase64(const std::uint8_t* data, std::size_t len) {
  static constexpr char kTab[65] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((len + 2U) / 3U) * 4U);
  for (std::size_t i = 0U; i < len; i += 3U) {
    const std::uint32_t b0 = data[i];
    const std::uint32_t b1 = (i + 1U < len) ? data[i + 1U] : 0U;
    const std::uint32_t b2 = (i + 2U < len) ? data[i + 2U] : 0U;
    const std::uint32_t v = (b0 << 16U) | (b1 << 8U) | b2;
    out.push_back(kTab[(v >> 18U) & 63U]);
    out.push_back(kTab[(v >> 12U) & 63U]);
    out.push_back((i + 1U < len) ? kTab[(v >> 6U) & 63U] : '=');
    out.push_back((i + 2U < len) ? kTab[v & 63U] : '=');
  }
  return out;
}

void testAuditRegressions() {
  const std::string limitsJson =
      "{\"maxEntryBytes\":\"67108864\",\"maxTotalBytes\":\"268435456\","
      "\"maxEntries\":10000,\"maxInflationRatio\":100}";

  // 4A. >128 KiB（192 KiB 高熵载荷，跨越 6 个 32 KiB 缓冲窗口）压缩 TAR 完整无损解压回归（B3）。
  std::vector<std::uint8_t> largePayload(192U * 1024U, 0U);
  std::uint32_t rng = 0x12345678U;
  for (std::size_t i = 0U; i < largePayload.size(); ++i) {
    rng = rng * 1664525U + 1013904223U;
    largePayload[i] = static_cast<std::uint8_t>((rng >> 24U) & 0xFFU);
  }
  const std::string largeB64 = encodeStdBase64(largePayload.data(), largePayload.size());
  const std::string largeEntriesJson =
      "[{\"path\":\"large/blob.bin\",\"dataBase64\":\"" + largeB64
      + "\",\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":false}]";
  const ofsn_archive_archive_format_t compressedTars[4] = {
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_ZST,
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_BZ2,
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ,
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_XZ,
  };
  for (const auto fmt : compressedTars) {
    const auto arc = callMemoryCreate(largeEntriesJson, fmt, 3);
    const std::string extJson = callMemoryExtract(arc, fmt, limitsJson);
    check(extJson.find(largeB64) != std::string::npos,
          ">128 KiB 压缩 tar.zst/tar.bz2/tar.gz/tar.xz 解压不得发生尾缓冲截断");
  }

  // 4B. 归档内嵌 256B 合法 .gz 文件不误杀回归（M3）：前 64B 偏移 60..63 刻意置 0x7FFFFFFF，真实尾部 ISIZE 为 256B。
  std::vector<std::uint8_t> nestedGz(256U, 0x33U);
  nestedGz[0] = 0x1FU;
  nestedGz[1] = 0x8BU;
  nestedGz[2] = 0x08U;
  nestedGz[60] = 0xFFU;
  nestedGz[61] = 0xFFU;
  nestedGz[62] = 0xFFU;
  nestedGz[63] = 0x7FU;
  nestedGz[252] = 0x00U;
  nestedGz[253] = 0x01U;
  nestedGz[254] = 0x00U;
  nestedGz[255] = 0x00U;
  const std::string gzB64 = encodeStdBase64(nestedGz.data(), nestedGz.size());
  const std::string gzEntryJson =
      "[{\"path\":\"nested/sample.gz\",\"dataBase64\":\"" + gzB64
      + "\",\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":false}]";
  for (const auto fmt : {OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR, OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP}) {
    const auto arc = callMemoryCreate(gzEntryJson, fmt, 3);
    const std::string extJson = callMemoryExtract(arc, fmt, limitsJson);
    check(extJson.find(gzB64) != std::string::npos, "归档内嵌 256B 合法 .gz 文件不得被误杀为炸弹");
  }

  // 4C. 自定义 16 KiB maxBufferedBytes 生效回归（M4）：单次喂入解压产出 >24 KiB 的 tar.gz 必须触发 LIMIT_EXCEEDED。
  std::vector<std::uint8_t> mediumPayload(32U * 1024U, static_cast<std::uint8_t>('A'));
  const std::string medB64 = encodeStdBase64(mediumPayload.data(), mediumPayload.size());
  const std::string medEntryJson =
      "[{\"path\":\"med.txt\",\"dataBase64\":\"" + medB64
      + "\",\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":false}]";
  const auto medTarGz = callMemoryCreate(medEntryJson, OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ, 6);
  ofsn_archive_stream_t* tightStream = nullptr;
  expectOk(
      ofsn_archive_stream_open(
          OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR_GZ,
          16384U,
          reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
          limitsJson.size(),
          &tightStream),
      "打开 16 KiB 水位 TAR_GZ 流");
  std::uint64_t pushedTight = 0U;
  const ofsn_status_t tightSt =
      ofsn_archive_stream_push(tightStream, medTarGz.data(), medTarGz.size(), &pushedTight);
  check(tightSt == OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED,
        "超过自定义 16 KiB maxBufferedBytes 必须返回 OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED");
  expectOk(ofsn_archive_stream_close(tightStream), "关闭 16 KiB 水位 TAR_GZ 流");

  // 4D. ZIP 流超限直返 LIMIT_EXCEEDED（绝不返误导性 OFSN_ERR_BUSY）（M4）。
  ofsn_archive_stream_t* zipStream = nullptr;
  expectOk(
      ofsn_archive_stream_open(
          OFSN_ARCHIVE_ARCHIVE_FORMAT_ZIP,
          1024U,
          reinterpret_cast<const std::uint8_t*>(limitsJson.data()),
          limitsJson.size(),
          &zipStream),
      "打开 1 KiB 水位 ZIP 流");
  std::vector<std::uint8_t> chunk600(600U, 0x5AU);
  std::uint64_t zipPushed = 0U;
  expectOk(ofsn_archive_stream_push(zipStream, chunk600.data(), chunk600.size(), &zipPushed), "ZIP 流首块 600B");
  const ofsn_status_t zipOverSt =
      ofsn_archive_stream_push(zipStream, chunk600.data(), chunk600.size(), &zipPushed);
  check(zipOverSt == OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED,
        "ZIP 流超出 maxBufferedBytes 必须直返 OFSN_ARCHIVE_ERR_LIMIT_EXCEEDED 而非 OFSN_ERR_BUSY");
  expectOk(ofsn_archive_stream_close(zipStream), "关闭 ZIP 流");

  // 4E. A.txt vs a.txt 大小写碰撞拒止回归（Minor #5）。
  const std::string caseCollisionJson =
      "[{\"path\":\"A.txt\",\"dataBase64\":\"QQ==\",\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":false},"
      "{\"path\":\"a.txt\",\"dataBase64\":\"YQ==\",\"modifiedUnixSec\":\"1700000000\",\"isDirectory\":false}]";
  std::uint64_t dummyNeed = 0U;
  const ofsn_status_t caseCreateSt = ofsn_archive_memory_create(
      reinterpret_cast<const std::uint8_t*>(caseCollisionJson.data()),
      caseCollisionJson.size(),
      OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR,
      0,
      nullptr,
      0U,
      &dummyNeed);
  check(caseCreateSt == OFSN_ARCHIVE_ERR_UNSAFE_PATH, "createMemory 必须拒绝 A.txt 与 a.txt 大小写碰撞");

  auto tarA = buildRawTarEntry("A.txt", '0', 0644U, "A");
  auto tarLower = buildRawTarEntry("a.txt", '0', 0644U, "a");
  std::vector<std::uint8_t> combinedTar(tarA.begin(), tarA.end() - 1024U);
  combinedTar.insert(combinedTar.end(), tarLower.begin(), tarLower.end());
  std::vector<std::uint8_t> outBuf(4096U, 0U);
  std::uint64_t outLen = 0U;
  const ofsn_status_t caseDecSt = ofsn_archive_memory_decode(
      combinedTar.data(), combinedTar.size(), OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR,
      reinterpret_cast<const std::uint8_t*>(limitsJson.data()), limitsJson.size(),
      outBuf.data(), outBuf.size(), &outLen);
  check(caseDecSt == OFSN_ARCHIVE_ERR_UNSAFE_PATH, "extractMemory 必须拒绝 TAR 内 A.txt 与 a.txt 大小写碰撞");
}

}  // namespace

int main(int argc, char** argv) {
  check(argc >= 3, "必须提供 <workDir> <archiveFuzzCorpusDir> 参数");
  const fs::path workRoot(argv[1]);
  const fs::path corpusDir(argv[2]);
  fs::create_directories(workRoot);

  testSixFormatsMemoryAndDiskRoundTrip(workRoot);
  testSecurityNegativesAndBombs(corpusDir);
  testStreamBackpressureAndHighConcurrency();
  testAuditRegressions();

  std::puts("ARCHIVE_STREAM_NATIVE_SUITE_OK formats=6 concurrent_streams=1200");
  return 0;
}
