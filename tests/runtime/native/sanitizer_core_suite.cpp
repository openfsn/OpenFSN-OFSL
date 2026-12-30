// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// C++ Core ASan+UBSan 真实安全与边界回归套件：覆盖 L0/Runtime、json Core、uri Core 与 memory_buffer Core 的正负向路径。

#include "ofsn_alloc.h"
#include "ofsn_l0_security.hpp"
#include "ofsn_status.h"
#include "json_core.h"
#include "uri_core.hpp"
#include "memory_buffer_core.h"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace {

struct SuiteState final {
  std::uint64_t checks = 0U;
  std::uint64_t failures = 0U;

  void expect(bool condition, const char* label) {
    ++checks;
    if (!condition) {
      ++failures;
      std::fprintf(stderr, "[sanitizer_core_suite] FAIL: %s\n", label);
    }
  }

  template <typename Callable>
  void expectThrows(Callable&& fn, const char* label) {
    ++checks;
    try {
      fn();
      ++failures;
      std::fprintf(stderr, "[sanitizer_core_suite] FAIL (未抛出异常): %s\n", label);
    } catch (const std::exception&) {
    } catch (...) {
      ++failures;
      std::fprintf(stderr, "[sanitizer_core_suite] FAIL (非 std::exception): %s\n", label);
    }
  }
};

struct HandlePayload final {
  std::uint64_t tag = 0U;
  std::uint32_t seq = 0U;
};

void runL0AndRuntimeChecks(SuiteState& state) {
  void* p = ofsn_alloc(256U);
  state.expect(p != nullptr, "ofsn_alloc(256) 成功");
  if (p != nullptr) {
    std::memset(p, 0x5a, 256U);
    ofsl::runtime::l0::secure_zero(p, 256U);
    auto* bytes = static_cast<const std::uint8_t*>(p);
    bool allZero = true;
    for (std::size_t i = 0U; i < 256U; ++i) {
      if (bytes[i] != 0U) {
        allZero = false;
        break;
      }
    }
    state.expect(allZero, "secure_zero 清零验证");
    ofsn_free(p);
    ofsn_free(p);  // 幂等双释放防护
  }

  std::size_t mulOut = 0U;
  state.expect(
      !ofsl::runtime::l0::checked_mul_size(std::numeric_limits<std::size_t>::max(), 2U, &mulOut),
      "checked_mul_size 溢出拒止");
  state.expect(
      ofsl::runtime::l0::checked_mul_size(1024U, 64U, &mulOut) && mulOut == 65536U,
      "checked_mul_size 正常乘法");

  state.expect(ofsl::runtime::l0::is_windows_reserved_device_name("CON.txt", 7U), "保留设备名 CON.txt");
  state.expect(ofsl::runtime::l0::is_windows_reserved_device_name("lpt9 ", 5U), "保留设备名 lpt9");
  state.expect(!ofsl::runtime::l0::is_windows_reserved_device_name("console.txt", 11U), "常规文件名放行");

  ofsl::runtime::l0::GenerationalHandleTable<HandlePayload, 14U> table(4U, 3U);
  const std::uint64_t h1 = table.allocate(HandlePayload{0x1111ULL, 1U});
  state.expect(h1 != 0U && table.borrow(h1) != nullptr && table.borrow(h1)->seq == 1U, "L0 句柄分配借用");
  state.expect(table.release(h1), "L0 句柄释放");
  state.expect(!table.release(h1), "L0 句柄重复释放拒止");
  state.expect(table.borrow(h1) == nullptr, "L0 释放后旧句柄不可借用");

  const std::uint64_t h2 = table.allocate(HandlePayload{0x2222ULL, 2U});
  state.expect(h2 != 0U && h2 != h1, "L0 句柄复用递增代次");
  state.expect(table.borrow(h1) == nullptr, "L0 代次防 ABA");
  state.expect(table.release(h2), "L0 二代释放");

  const std::uint64_t h3 = table.allocate(HandlePayload{0x3333ULL, 3U});
  state.expect(h3 != 0U && table.release(h3), "L0 三代触发槽位退役");
  state.expect(table.retiredCount() == 1U, "L0 槽位永久退役计数");
}

void runJsonCoreChecks(SuiteState& state) {
  auto asBytes = [](std::string_view text) {
    return reinterpret_cast<const std::uint8_t*>(text.data());
  };

  // 1. 合法嵌套 JSON 校验与规范化（含 UTF-8 键序与容量探测）。
  const std::string validDoc = R"({"z":1,"a":[true,false,null,-0,3.5,"hi\u0021"],"m":{"b":"x","a":"y"}})";
  std::int32_t valid = 0;
  state.expect(
      ofsl::json::jsonValidate(asBytes(validDoc), validDoc.size(), 64U, 1024U, 65536U, &valid) == OFSN_OK && valid == 1,
      "jsonValidate 合法复杂文档");

  std::uint64_t required = 0U;
  std::vector<std::uint8_t> smallBuf(4U, 0U);
  state.expect(
      ofsl::json::jsonCanonicalize(
          asBytes(validDoc), validDoc.size(), 64U, 1024U, 65536U,
          smallBuf.data(), smallBuf.size(), &required) == OFSN_ERR_BUFFER_TOO_SMALL && required > 4U,
      "jsonCanonicalize 容量不足探测");

  std::vector<std::uint8_t> canonBuf(static_cast<std::size_t>(required), 0U);
  std::uint64_t written = 0U;
  state.expect(
      ofsl::json::jsonCanonicalize(
          asBytes(validDoc), validDoc.size(), 64U, 1024U, 65536U,
          canonBuf.data(), canonBuf.size(), &written) == OFSN_OK && written == required,
      "jsonCanonicalize 精确写出");
  const std::string canonStr(reinterpret_cast<const char*>(canonBuf.data()), static_cast<std::size_t>(written));
  state.expect(canonStr.find(R"("a":[)") < canonStr.find(R"("m":{)"), "jsonCanonicalize 键序升序");

  // 2. 负向边界：深嵌套、超节点、超字节、重复键、控制字符、畸形数字、非法 UTF-8、尾部垃圾。
  const std::string deep = std::string(96U, '[') + "0" + std::string(96U, ']');
  valid = 1;
  (void)ofsl::json::jsonValidate(asBytes(deep), deep.size(), 64U, 1024U, 65536U, &valid);
  state.expect(valid == 0, "jsonValidate 拒绝超深度嵌套");

  const std::string manyNodes = "[1,2,3,4,5,6,7,8,9,10]";
  valid = 1;
  (void)ofsl::json::jsonValidate(asBytes(manyNodes), manyNodes.size(), 64U, 5U, 65536U, &valid);
  state.expect(valid == 0, "jsonValidate 拒绝超 maxNodes");

  valid = 1;
  (void)ofsl::json::jsonValidate(asBytes(validDoc), validDoc.size(), 64U, 1024U, 8U, &valid);
  state.expect(valid == 0, "jsonValidate 拒绝超 maxBytes");

  const char* const invalidDocs[] = {
      R"({"k":1,"k":2})",
      R"({"a":01})",
      R"({"a":1.})",
      R"({"a":1e+})",
      "{\"a\":\"\x01\"}",
      R"({"a":"\uD800"})",
      R"({"a":1} trailing)",
      "",
      "{",
  };
  for (const char* bad : invalidDocs) {
    const std::string_view sv(bad);
    valid = 1;
    (void)ofsl::json::jsonValidate(asBytes(sv), sv.size(), 64U, 1024U, 65536U, &valid);
    state.expect(valid == 0, "jsonValidate 拒绝畸形/重复键/孤立代理项输入");
  }

  // 3. jsonFormat / jsonPointer / jsonPatch 正负向。
  std::uint64_t fmtReq = 0U;
  state.expect(
      ofsl::json::jsonFormat(asBytes(validDoc), validDoc.size(), 2U, 64U, 1024U, 65536U, nullptr, 0U, &fmtReq)
          == OFSN_OK && fmtReq > validDoc.size(),
      "jsonFormat 长度探测");
  std::vector<std::uint8_t> fmtSmall(4U, 0U);
  std::uint64_t fmtSmallReq = 0U;
  state.expect(
      ofsl::json::jsonFormat(
          asBytes(validDoc), validDoc.size(), 2U, 64U, 1024U, 65536U,
          fmtSmall.data(), fmtSmall.size(), &fmtSmallReq) == OFSN_ERR_BUFFER_TOO_SMALL && fmtSmallReq == fmtReq,
      "jsonFormat 容量不足拒绝");
  std::vector<std::uint8_t> fmtBuf(static_cast<std::size_t>(fmtReq), 0U);
  state.expect(
      ofsl::json::jsonFormat(
          asBytes(validDoc), validDoc.size(), 2U, 64U, 1024U, 65536U,
          fmtBuf.data(), fmtBuf.size(), &fmtReq) == OFSN_OK,
      "jsonFormat 格式化成功");

  const std::string ptrDoc = R"({"a/b":{"c~d":[10,20,30]}})";
  const std::string ptrPath = "/a~1b/c~0d/1";
  std::int32_t exists = 0;
  state.expect(
      ofsl::json::jsonPointerExists(
          asBytes(ptrDoc), ptrDoc.size(), ptrPath.data(), ptrPath.size(),
          64U, 1024U, 65536U, &exists) == OFSN_OK && exists == 1,
      "jsonPointerExists RFC6901 转义路径命中");

  std::vector<std::uint8_t> ptrOut(64U, 0U);
  std::uint64_t ptrLen = 0U;
  state.expect(
      ofsl::json::jsonPointerGet(
          asBytes(ptrDoc), ptrDoc.size(), ptrPath.data(), ptrPath.size(),
          64U, 1024U, 65536U, ptrOut.data(), ptrOut.size(), &ptrLen) == OFSN_OK
          && std::string_view(reinterpret_cast<const char*>(ptrOut.data()), static_cast<std::size_t>(ptrLen)) == "20",
      "jsonPointerGet 返回值精确匹配");

  const std::string badPtr = "no_leading_slash";
  state.expect(
      ofsl::json::jsonPointerGet(
          asBytes(ptrDoc), ptrDoc.size(), badPtr.data(), badPtr.size(),
          64U, 1024U, 65536U, ptrOut.data(), ptrOut.size(), &ptrLen) != OFSN_OK,
      "jsonPointerGet 拒绝无前导斜杠指针");

  const std::string patchOk = R"([{"op":"test","path":"/a~1b/c~0d/1","value":20},{"op":"replace","path":"/a~1b/c~0d/1","value":99},{"op":"add","path":"/added","value":"ok"}])";
  std::vector<std::uint8_t> patchOut(512U, 0U);
  std::uint64_t patchLen = 0U;
  state.expect(
      ofsl::json::jsonPatchApply(
          asBytes(ptrDoc), ptrDoc.size(), asBytes(patchOk), patchOk.size(),
          64U, 1024U, 65536U, patchOut.data(), patchOut.size(), &patchLen) == OFSN_OK,
      "jsonPatchApply 正向执行");
  const std::string patchedStr(reinterpret_cast<const char*>(patchOut.data()), static_cast<std::size_t>(patchLen));
  state.expect(patchedStr.find("99") != std::string::npos && patchedStr.find("added") != std::string::npos,
      "jsonPatchApply 结果包含新值");

  const std::string patchBadTest = R"([{"op":"test","path":"/a~1b/c~0d/1","value":12345}])";
  state.expect(
      ofsl::json::jsonPatchApply(
          asBytes(ptrDoc), ptrDoc.size(), asBytes(patchBadTest), patchBadTest.size(),
          64U, 1024U, 65536U, patchOut.data(), patchOut.size(), &patchLen) != OFSN_OK,
      "jsonPatchApply test 断言失败拒绝");
}

void runUriCoreChecks(SuiteState& state) {
  const auto parsed = ofsl::uri::parseUri("https://[::1]:8443/v1/a/../b?k=1&k=2#frag");
  state.expect(parsed.scheme.has_value() && *parsed.scheme == "https", "parseUri scheme");
  state.expect(parsed.authority.has_value() && *parsed.authority == "[::1]:8443", "parseUri authority");
  state.expect(parsed.fragment.has_value() && *parsed.fragment == "frag", "parseUri fragment");

  const std::string formatted = ofsl::uri::formatUri(parsed);
  state.expect(formatted.find("[::1]:8443") != std::string::npos, "formatUri 往返");

  const std::string normalized = ofsl::uri::normalizeUri("HTTP://Example.COM:80/a/%7euser");
  state.expect(normalized.rfind("http://", 0U) == 0U && normalized.find("%7E") != std::string::npos,
      "normalizeUri 协议小写与百分号大写规范化");

  const std::string resolved = ofsl::uri::resolveUri("https://example.com/dir/page.html", "../assets/app.js");
  state.expect(resolved == "https://example.com/assets/app.js", "resolveUri 相对路径解析");

  const auto url = ofsl::uri::parseUrl("http://127.0.0.1:8080/a/b/../c?foo=bar+baz&empty=");
  state.expect(url.scheme == "http" && url.host == "127.0.0.1" && url.port.has_value() && *url.port == 8080U,
      "parseUrl 主机与端口");
  const std::string urlFormatted = ofsl::uri::formatUrl(url);
  state.expect(urlFormatted.find("127.0.0.1:8080") != std::string::npos, "formatUrl 往返");

  const auto query = ofsl::uri::parseFormQuery("a=1&b=hello%20world&a=2&empty=");
  state.expect(query.size() == 4U, "parseFormQuery 项数");
  const std::string encodedQuery = ofsl::uri::formatFormQuery(query);
  state.expect(encodedQuery.find("a=1") != std::string::npos && encodedQuery.find("a=2") != std::string::npos,
      "formatFormQuery 往返");

  // 负向边界：非法控制字符、CRLF、越界端口、非法 percent-encoding。
  state.expectThrows([] { (void)ofsl::uri::parseUrl("http://example.com/\r\ninjected"); }, "parseUrl 拒绝 CRLF");
  state.expectThrows([] { (void)ofsl::uri::parseUrl("http://example.com:99999/bad"); }, "parseUrl 拒绝越界端口");
  state.expectThrows([] { (void)ofsl::uri::parseUri("http://example.com/%ZZ"); }, "parseUri 拒绝非法百分号编码");
  state.expectThrows([] { (void)ofsl::uri::parseUrl("/relative/no-scheme"); }, "parseUrl 拒绝缺 scheme 相对路径");
}

void runMemoryBufferCoreChecks(SuiteState& state) {
  ofsl::memory_buffer::MemoryBufferCore core;
  const std::vector<std::uint8_t> sample{0x00U, 0x11U, 0x22U, 0x33U, 0x44U};
  state.expect(core.bytesCopy(sample) == sample, "MemoryBufferCore::bytesCopy");
  state.expect(core.bytesEqual(sample, sample), "MemoryBufferCore::bytesEqual");
  state.expect(core.bytesCompare(std::vector<std::uint8_t>{1U, 2U}, std::vector<std::uint8_t>{1U, 3U}) == -1,
      "MemoryBufferCore::bytesCompare");
  const auto found = core.bytesFind(sample, std::vector<std::uint8_t>{0x22U, 0x33U}, 0U);
  state.expect(found.found && found.offset == 2U, "MemoryBufferCore::bytesFind");

  const std::uint64_t handle = core.bufferCreate(16U);
  state.expect(handle != 0U && core.bufferGetMaxSize(handle) == 16U, "bufferCreate 上限");
  core.bufferAppend(handle, sample);
  core.bufferInsert(handle, 2U, std::vector<std::uint8_t>{0xaaU, 0xbbU});
  state.expect(core.bufferGetSize(handle) == 7U, "bufferInsert 后长度");
  const auto slice = core.bufferRead(handle, 2U, 2U);
  state.expect(slice == std::vector<std::uint8_t>({0xaaU, 0xbbU}), "bufferRead 内容");
  core.bufferErase(handle, 2U, 2U);
  state.expect(core.bufferRead(handle, 0U, 5U) == sample, "bufferErase 后恢复原内容");

  // 负向边界：超过 maxSize、越界 offset、销毁后 UAF。
  state.expectThrows([&] { core.bufferAppend(handle, std::vector<std::uint8_t>(32U, 0xffU)); },
      "bufferAppend 超 maxSize 拒绝");
  state.expectThrows([&] { (void)core.bufferRead(handle, 100U, 1U); }, "bufferRead 越界拒绝");
  state.expectThrows([&] { (void)core.bytesFill(4U, 0x1ffU); }, "bytesFill 非法字节值拒绝");

  core.bufferReserve(handle, 16U);
  core.bufferResize(handle, 8U, 0x55U);
  state.expect(core.bufferGetSize(handle) == 8U, "bufferResize 扩容与填充");
  core.bufferClear(handle);
  state.expect(core.bufferGetSize(handle) == 0U, "bufferClear 清零长度");
  const auto zeroed = core.bytesSecureZero(12U);
  state.expect(zeroed.size() == 12U && zeroed[0] == 0U && zeroed[11] == 0U, "bytesSecureZero 全零校验");

  core.bufferDestroy(handle);
  state.expectThrows([&] { (void)core.bufferGetSize(handle); }, "bufferDestroy 后旧句柄 UAF 拒绝");
}

}  // namespace

int main() {
  SuiteState state;
  runL0AndRuntimeChecks(state);
  runJsonCoreChecks(state);
  runUriCoreChecks(state);
  runMemoryBufferCoreChecks(state);
  if (state.failures != 0U) {
    std::fprintf(stderr, "SANITIZER_CORE_SUITE_FAILED checks=%llu failures=%llu\n",
        static_cast<unsigned long long>(state.checks),
        static_cast<unsigned long long>(state.failures));
    return 1;
  }
  std::printf("SANITIZER_CORE_SUITE_OK checks=%llu\n", static_cast<unsigned long long>(state.checks));
  return 0;
}
