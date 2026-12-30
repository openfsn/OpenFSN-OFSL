// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave2-security-p5-and-seal-222
// OFSTD 增量（Decimal/Collections/TextUtils/TextCodec/Binary/Time）与 crypto_otp/crypto_jose 全向量 + 安全红线负测 Native 套件。

#include "ofsn_binary.h"
#include "ofsn_cancel_id_registry.hpp"
#include "ofsn_collections.h"
#include "ofsn_numeric.h"
#include "ofsn_runtime.h"
#include "ofsn_text_codec.h"
#include "ofsn_text_utils.h"
#include "ofsn_time.h"

#if !defined(OFSL_SKIP_CRYPTO_SUITE)
#include "ofsn_crypto_jose.h"
#include "ofsn_crypto_otp.h"
#endif

#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <string>
#include <string_view>
#include <vector>

#if defined(_WIN32)
// 暴露测试可执行文件本地 CancelIdTable 查询钩子，供独立 ofsl_text_utils.dll 在未加载 ofsl_execution.dll 时跨 PE 核验真实取消令牌。
extern "C" __declspec(dllexport) ofsn_status_t ofsn_execution_cancel_id_query(
    std::uint64_t token_id, std::int32_t* out_value) {
  return ofsl::runtime::cancelIdIsTriggeredLocal(token_id, out_value);
}
#endif

namespace {

void check(bool cond, const char* msg) {
  if (!cond) {
    std::fprintf(stderr, "[FAIL] ofstd_crypto_jose_native_suite 断言失败：%s\n", msg);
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
    std::fprintf(stderr, "[FAIL] %s 预期失败，实际返回 OFSN_OK\n", label);
    std::exit(1);
  }
}

std::vector<std::uint8_t> readBinFile(const std::string& path) {
  std::ifstream ifs(path, std::ios::binary | std::ios::ate);
  check(static_cast<bool>(ifs), "打开临时测试密钥文件失败");
  const auto sz = ifs.tellg();
  check(sz > 0, "临时测试密钥文件为空");
  std::vector<std::uint8_t> data(static_cast<std::size_t>(sz));
  ifs.seekg(0, std::ios::beg);
  ifs.read(reinterpret_cast<char*>(data.data()), sz);
  check(static_cast<bool>(ifs), "读取临时测试密钥字节失败");
  return data;
}

std::string b64UrlEncode(const std::string_view input) {
  static constexpr char kTab[65] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  std::string out;
  out.reserve(((input.size() + 2U) / 3U) * 4U);
  std::size_t i = 0U;
  while (i + 3U <= input.size()) {
    const std::uint32_t v = (static_cast<std::uint32_t>(static_cast<unsigned char>(input[i])) << 16U)
        | (static_cast<std::uint32_t>(static_cast<unsigned char>(input[i + 1U])) << 8U)
        | static_cast<std::uint32_t>(static_cast<unsigned char>(input[i + 2U]));
    out.push_back(kTab[(v >> 18U) & 63U]);
    out.push_back(kTab[(v >> 12U) & 63U]);
    out.push_back(kTab[(v >> 6U) & 63U]);
    out.push_back(kTab[v & 63U]);
    i += 3U;
  }
  const std::size_t rem = input.size() - i;
  if (rem == 1U) {
    const std::uint32_t v = static_cast<std::uint32_t>(static_cast<unsigned char>(input[i])) << 16U;
    out.push_back(kTab[(v >> 18U) & 63U]);
    out.push_back(kTab[(v >> 12U) & 63U]);
  } else if (rem == 2U) {
    const std::uint32_t v = (static_cast<std::uint32_t>(static_cast<unsigned char>(input[i])) << 16U)
        | (static_cast<std::uint32_t>(static_cast<unsigned char>(input[i + 1U])) << 8U);
    out.push_back(kTab[(v >> 18U) & 63U]);
    out.push_back(kTab[(v >> 12U) & 63U]);
    out.push_back(kTab[(v >> 6U) & 63U]);
  }
  return out;
}

inline const std::uint8_t* u8p(const std::string& s) noexcept {
  return reinterpret_cast<const std::uint8_t*>(s.data());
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

void testDecimalSuite() {
  // 1. 0.1 + 0.2 === 0.3 与基本算术/比较
  const std::string sum = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_decimal_add("0.1", 3U, "0.2", 3U, 34U, OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_EVEN, b, c, n);
      },
      "Decimal 0.1+0.2");
  check(sum == "0.3", "Decimal 0.1 + 0.2 必须精确等于 0.3");

  std::int32_t cmp = 0;
  expectOk(ofsn_decimal_compare("0.30", 4U, "0.3", 3U, &cmp), "Decimal compare");
  check(cmp == 0, "0.30 与 0.3 数值相等");

  // 2. 全部 8 种舍入模式对 2.5 / -2.5 量化到 scale=0 精确校验
  struct RoundCase final {
    const char* input;
    ofsn_numeric_decimal_rounding_mode_t mode;
    const char* expected;
  };
  const RoundCase cases[] = {
      {"2.5", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_EVEN, "2"},
      {"3.5", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_EVEN, "4"},
      {"2.5", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_UP, "3"},
      {"2.5", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_DOWN, "2"},
      {"2.1", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_UP, "3"},
      {"2.9", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_DOWN, "2"},
      {"-2.1", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_CEILING, "-2"},
      {"-2.1", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_FLOOR, "-3"},
      {"2.5", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_ODD, "3"},
      {"3.5", OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_ODD, "3"},
  };
  for (const auto& rc : cases) {
    const std::string got = callStringApi(
        [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_decimal_quantize_convert(rc.input, std::strlen(rc.input), 0, rc.mode, b, c, n);
        },
        "Decimal quantize 8 种舍入");
    check(got == rc.expected, "Decimal 8 种舍入模式结果必须精确匹配");
  }

  // 3. 安全硬顶：prec=1025 与 exp=1000000 即时拒止
  std::uint8_t tmp[64]{};
  std::uint64_t len = 0U;
  expectFail(
      ofsn_decimal_normalize("1.23", 4U, 1025U, OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_EVEN, tmp, sizeof(tmp), &len),
      "Decimal prec=1025 拒绝");
  expectFail(
      ofsn_decimal_normalize("1e1000000", 9U, 34U, OFSN_NUMERIC_DECIMAL_ROUNDING_MODE_HALF_EVEN, tmp, sizeof(tmp), &len),
      "Decimal exp=1000000 拒绝");
}

void testCollectionsDeltaSuite() {
  // 1. OrderedMap set/get/remove/range
  std::string entries = "[]";
  const auto mapSet = [&](const char* k, const char* v) {
    entries = callStringApi(
        [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_collections_ordered_map_set(
              reinterpret_cast<const std::uint8_t*>(entries.data()), entries.size(),
              k, std::strlen(k), v, std::strlen(v), b, c, n);
        },
        "OrderedMap set");
  };
  mapSet("c", "3");
  mapSet("a", "1");
  mapSet("b", "2");
  check(entries.find("\"key\":\"a\"") < entries.find("\"key\":\"b\"")
            && entries.find("\"key\":\"b\"") < entries.find("\"key\":\"c\""),
        "OrderedMap 必须按 UTF-8 字典序升序维护");

  std::uint8_t getBuf[128]{};
  std::uint64_t getLen = 0U;
  std::int32_t present = 0;
  expectOk(
      ofsn_collections_ordered_map_get(
          reinterpret_cast<const std::uint8_t*>(entries.data()), entries.size(),
          "b", 1U, getBuf, sizeof(getBuf), &getLen, &present),
      "OrderedMap get");
  check(present == 1 && std::string(reinterpret_cast<char*>(getBuf), static_cast<std::size_t>(getLen)) == "2",
        "OrderedMap get b 必须返回 2");

  const std::string ranged = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_collections_ordered_map_range_query(
            reinterpret_cast<const std::uint8_t*>(entries.data()), entries.size(),
            "a", 1U, "b", 1U, b, c, n);
      },
      "OrderedMap range");
  check(ranged.find("\"key\":\"a\"") != std::string::npos
            && ranged.find("\"key\":\"b\"") != std::string::npos
            && ranged.find("\"key\":\"c\"") == std::string::npos,
        "OrderedMap range [a,b] 精确裁剪");

  // 2. OrderedSet insert/exists/remove/range
  std::string setJson = "[]";
  setJson = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_collections_ordered_set_insert(
            reinterpret_cast<const std::uint8_t*>(setJson.data()), setJson.size(), "beta", 4U, b, c, n);
      },
      "OrderedSet insert beta");
  setJson = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_collections_ordered_set_insert(
            reinterpret_cast<const std::uint8_t*>(setJson.data()), setJson.size(), "alpha", 5U, b, c, n);
      },
      "OrderedSet insert alpha");
  std::int32_t exists = 0;
  expectOk(
      ofsn_collections_ordered_set_exists(
          reinterpret_cast<const std::uint8_t*>(setJson.data()), setJson.size(), "alpha", 5U, &exists),
      "OrderedSet exists");
  check(exists == 1, "OrderedSet 必须包含 alpha");

  // 3. PriorityQueue push/peek/pop 最小堆确定性
  std::string pqJson = "[]";
  pqJson = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_collections_priority_queue_push(
            reinterpret_cast<const std::uint8_t*>(pqJson.data()), pqJson.size(), 20, "\"low\"", 5U, b, c, n);
      },
      "PQ push 20");
  pqJson = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_collections_priority_queue_push(
            reinterpret_cast<const std::uint8_t*>(pqJson.data()), pqJson.size(), 5, "\"high\"", 6U, b, c, n);
      },
      "PQ push 5");
  const std::string popRes = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_collections_priority_queue_pop(
            reinterpret_cast<const std::uint8_t*>(pqJson.data()), pqJson.size(), b, c, n);
      },
      "PQ pop");
  check(popRes.find("\"priority\":\"5\"") != std::string::npos || popRes.find("\"priority\":5") != std::string::npos,
        "PriorityQueue pop 必须先弹出最小优先级 5");

  // 4. BitSet 常规操作 + 67,108,865 超硬顶即时拒
  auto bs = callBytesApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) { return ofsn_collections_bitset_create(128U, b, c, n); },
      "BitSet create 128");
  bs = callBytesApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_collections_bitset_set(bs.data(), bs.size(), 7U, 1, b, c, n);
      },
      "BitSet set 7");
  bs = callBytesApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_collections_bitset_set(bs.data(), bs.size(), 65U, 1, b, c, n);
      },
      "BitSet set 65");
  std::uint32_t cnt = 0U;
  expectOk(ofsn_collections_bitset_count(bs.data(), bs.size(), &cnt), "BitSet count");
  check(cnt == 2U, "BitSet count 必须等于 2");
  std::uint8_t dummy[16]{};
  std::uint64_t dummyLen = 0U;
  expectFail(ofsn_collections_bitset_create(67108865U, dummy, sizeof(dummy), &dummyLen), "BitSet 67,108,865 即时拒");
}

void testTextUtilsCodecBinaryTimeSuite() {
  // 1. text_utils: formatTemplate + 宽度超 4096 拒 + Myers Diff + >4 MiB 拒 + SemVer + parseArgs
  const std::string fmtArgs = "[\"OFSL\",\"222\"]";
  const std::string formatted = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_text_template_format(
            "hi {0}-{1:>5}", 13U,
            reinterpret_cast<const std::uint8_t*>(fmtArgs.data()), fmtArgs.size(),
            4096U, b, c, n);
      },
      "formatTemplate 正常格式化");
  check(formatted == "hi OFSL-  222", "formatTemplate 输出必须精确匹配");

  std::uint8_t smallBuf[64]{};
  std::uint64_t smallLen = 0U;
  expectFail(
      ofsn_text_template_format(
          "{0:4097}", 8U,
          reinterpret_cast<const std::uint8_t*>(fmtArgs.data()), fmtArgs.size(),
          4096U, smallBuf, sizeof(smallBuf), &smallLen),
      "formatTemplate 宽度 4097 必须拒绝");

  const std::string diffOut = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_text_diff_compare("a\nb\nc", 5U, "a\nx\nc", 5U, 0ULL, b, c, n);
      },
      "Myers diffLines");
  check(diffOut.find("\"op\":\"delete\"") != std::string::npos && diffOut.find("\"op\":\"insert\"") != std::string::npos,
        "Myers Diff 必须输出 delete/insert hunk");

  const std::string huge(4U * 1024U * 1024U + 16U, 'x');
  expectFail(
      ofsn_text_diff_compare(huge.data(), huge.size(), "a", 1U, 0ULL, smallBuf, sizeof(smallBuf), &smallLen),
      "diffLines >4 MiB 必须拒止");

  // 1B. 独审回归：formatTemplate {:0} 返回 OFSN_ERR_INVALID_ARG + 空指针拒止（Nit #1 / M13）。
  check(ofsn_text_template_format("{:0}", 4U, u8p(fmtArgs), fmtArgs.size(), 4096U, smallBuf, sizeof(smallBuf), &smallLen) == OFSN_ERR_INVALID_ARG,
        "formatTemplate {:0} 必须返回 OFSN_ERR_INVALID_ARG");
  check(ofsn_text_template_format(nullptr, 4U, u8p(fmtArgs), fmtArgs.size(), 4096U, smallBuf, sizeof(smallBuf), &smallLen) == OFSN_ERR_NULL_PTR,
        "formatTemplate pattern=nullptr 必须返回 OFSN_ERR_NULL_PTR");
  check(ofsn_text_diff_compare(nullptr, 4U, "a", 1U, 0ULL, smallBuf, sizeof(smallBuf), &smallLen) == OFSN_ERR_NULL_PTR,
        "diffLines before=nullptr 必须返回 OFSN_ERR_NULL_PTR");
  check(ofsn_text_cli_args_parse(reinterpret_cast<const std::uint8_t*>("[]"), 2U, nullptr, 2U, smallBuf, sizeof(smallBuf), &smallLen) == OFSN_ERR_NULL_PTR,
        "parseArgs specJson=nullptr 必须返回 OFSN_ERR_NULL_PTR");

  // 1C. 独审回归（B5）：diffLines 超行数（>65536）与大 D（>4096）毫秒级拒绝，杜绝 O(ND) CPU DoS。
  {
    std::string overLines;
    overLines.reserve(65540U * 2U);
    for (int i = 0; i < 65540; ++i) overLines += "a\n";
    const auto t0 = std::chrono::steady_clock::now();
    const ofsn_status_t st = ofsn_text_diff_compare(overLines.data(), overLines.size(), "b\n", 2U, 0ULL, smallBuf, sizeof(smallBuf), &smallLen);
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    check(st == OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED && ms < 2000, "diffLines >65536 行必须毫秒级拒止");
  }
  {
    std::string leftBigD, rightBigD;
    leftBigD.reserve(35000U);
    rightBigD.reserve(35000U);
    for (int i = 0; i < 5000; ++i) {
      leftBigD += "L" + std::to_string(i) + "\n";
      rightBigD += "R" + std::to_string(i) + "\n";
    }
    const auto t0 = std::chrono::steady_clock::now();
    const ofsn_status_t st = ofsn_text_diff_compare(leftBigD.data(), leftBigD.size(), rightBigD.data(), rightBigD.size(), 0ULL, smallBuf, sizeof(smallBuf), &smallLen);
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    check(st == OFSN_TEXT_UTILS_ERR_LIMIT_EXCEEDED && ms < 2000, "diffLines D>4096 必须毫秒级拒止");
  }

  // 1D. 独审回归（B5）：真实 cancelIdTrigger 中断 diffLines 返回 OFSN_TEXT_UTILS_ERR_CANCELLED。
  {
    std::uint64_t tokId = 0ULL;
    std::int32_t didTrigger = 0;
    expectOk(ofsl::runtime::cancelIdCreate(&tokId), "创建 cancelTokenId");
    check(tokId != 0ULL && tokId != ofsl::runtime::kCancelIdTriggeredSentinel, "cancelTokenId 非哨兵");
    expectOk(ofsl::runtime::cancelIdTrigger(tokId, &didTrigger), "触发 cancelIdTrigger");
    check(didTrigger == 1, "首次 cancelIdTrigger 返回 1");
#if defined(_WIN32) || defined(OFSL_SKIP_CRYPTO_SUITE)
    check(ofsn_text_diff_compare("a\nb\nc", 5U, "a\nx\nc", 5U, tokId, smallBuf, sizeof(smallBuf), &smallLen) == OFSN_TEXT_UTILS_ERR_CANCELLED,
          "真实 cancelIdTrigger 必须中断 diffLines");
#endif
    expectOk(ofsl::runtime::cancelIdRelease(tokId), "释放 cancelTokenId");
    check(ofsn_text_diff_compare("a\nb", 3U, "c\nd", 3U, ofsl::runtime::kCancelIdTriggeredSentinel, smallBuf, sizeof(smallBuf), &smallLen) == OFSN_TEXT_UTILS_ERR_CANCELLED,
          "哨兵 UINT64_MAX 兼容返回 CANCELLED");
  }

  const std::string sv = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_text_semver_parse("2.22.0-rc.1+build.7", 19U, b, c, n);
      },
      "SemVer parse");
  check(sv.find("\"major\":2") != std::string::npos && sv.find("\"minor\":22") != std::string::npos
            && sv.find("\"valid\":true") != std::string::npos,
        "SemVer 2.0.0 解析精确");
  std::int32_t svCmp = 0;
  expectOk(ofsn_text_semver_compare("2.22.0-rc.1", 11U, "2.22.0", 6U, &svCmp), "SemVer compare");
  check(svCmp < 0, "prerelease 必须小于正式版");
  std::int32_t sat = 0;
  expectOk(ofsn_text_semver_validate("2.22.0", 6U, "^2.20.0", 7U, &sat), "SemVer satisfies");
  check(sat == 1, "2.22.0 必须满足 ^2.20.0");

  const std::string cliArgs = "[\"--port=8080\",\"-v\",\"input.txt\"]";
  const std::string cliSpec =
      "{\"flags\":[{\"name\":\"port\",\"type\":\"number\"},{\"name\":\"verbose\",\"short\":\"v\",\"type\":\"boolean\"}]}";
  const std::string parsedArgs = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_text_cli_args_parse(
            reinterpret_cast<const std::uint8_t*>(cliArgs.data()), cliArgs.size(),
            cliSpec.data(), cliSpec.size(), b, c, n);
      },
      "parseArgs 纯 string[]");
  check(parsedArgs.find("input.txt") != std::string::npos && parsedArgs.find("8080") != std::string::npos,
        "parseArgs 必须正确解析 flags 与 positionals");

  // 2. text_codec: Base32 RFC 4648 向量 + 非零尾比特拒 + PercentEncoding RFC 3986
  const std::string b32 = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_text_base32_encode(reinterpret_cast<const std::uint8_t*>("foobar"), 6U, 0, 1, b, c, n);
      },
      "Base32 RFC 4648 foobar");
  check(b32 == "MZXW6YTBOI======", "RFC 4648 Base32('foobar') 必须为 MZXW6YTBOI======");
  const auto b32Dec = callBytesApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_text_base32_decode(b32.data(), b32.size(), 0, b, c, n);
      },
      "Base32 decode");
  check(std::string(reinterpret_cast<const char*>(b32Dec.data()), b32Dec.size()) == "foobar", "Base32 解码还原 foobar");
  // "MZXW6YTBOJ======" 末字符 'J' (01001) 的非零尾比特必须被严格拒绝
  expectFail(
      ofsn_text_base32_decode("MZXW6YTBOJ======", 16U, 0, smallBuf, sizeof(smallBuf), &smallLen),
      "Base32 非零尾比特必须拒止");

  const std::string pct = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_text_percent_encode("a b/c?~-._", 10U, 1, b, c, n);
      },
      "RFC 3986 percentEncode");
  check(pct == "a%20b%2Fc%3F~-._", "RFC 3986 componentMode 编码必须保留 unreserved 并转义保留符");
  const std::string pctDec = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_text_percent_decode(pct.data(), pct.size(), b, c, n);
      },
      "RFC 3986 percentDecode");
  check(pctDec == "a b/c?~-._", "PercentDecode 必须精确还原");

  // 3. binary: Varint LEB128/ZigZag + 第 10 字节 0x02 溢出拒 + Bits 读写
  const auto encU = callBytesApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) { return ofsn_binary_varint_unsigned_encode(300ULL, b, c, n); },
      "Varint encode 300");
  check(encU.size() == 2U && encU[0] == 0xACU && encU[1] == 0x02U, "LEB128(300) 必须为 0xAC 0x02");
  const std::string decS = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        const auto enc = callBytesApi(
            [](std::uint8_t* eb, std::uint64_t ec, std::uint64_t* en) {
              return ofsn_binary_varint_signed_encode(-42LL, eb, ec, en);
            },
            "ZigZag encode -42");
        return ofsn_binary_varint_signed_decode(enc.data(), enc.size(), 0U, b, c, n);
      },
      "ZigZag decode -42");
  check(decS.find("\"-42\"") != std::string::npos || decS.find("-42") != std::string::npos, "ZigZag 往返 -42");
  const std::uint8_t overflowVarint[10] = {0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x02};
  expectFail(
      ofsn_binary_varint_unsigned_decode(overflowVarint, sizeof(overflowVarint), 0U, smallBuf, sizeof(smallBuf), &smallLen),
      "Varint 第 10 字节 0x02 溢出必须拒绝");

  const std::uint8_t zero4[4] = {0, 0, 0, 0};
  const auto writtenBits = callBytesApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_binary_bits_write(zero4, sizeof(zero4), 5U, 11U, 0x5A5ULL, b, c, n);
      },
      "Bits write");
  std::uint64_t readBits = 0ULL;
  expectOk(ofsn_binary_bits_read(writtenBits.data(), writtenBits.size(), 5U, 11U, &readBits), "Bits read");
  check(readBits == 0x5A5ULL, "Bits 读写往返 0x5A5");

  // 4. time: 公历月末钳制 + ISO-8601 Duration
  const std::string m1 = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_calendar_months_add("2024-01-31T00:00:00Z", 20U, 1, b, c, n);
      },
      "2024-01-31 + 1m");
  check(m1 == "2024-02-29T00:00:00Z", "2024-01-31 + 1m 必须钳制为闰年 2024-02-29");
  const std::string y1 = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_calendar_years_add("2024-02-29T00:00:00Z", 20U, 1, b, c, n);
      },
      "2024-02-29 + 1y");
  check(y1 == "2025-02-28T00:00:00Z", "2024-02-29 + 1y 必须钳制为平年 2025-02-28");
  const std::string isoParts = callStringApi(
      [](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_iso_duration_parse("P1Y2M3DT4H5M6S", 14U, b, c, n);
      },
      "ISO-8601 Duration parse");
  const std::string isoFmt = callStringApi(
      [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
        return ofsn_iso_duration_format(
            reinterpret_cast<const std::uint8_t*>(isoParts.data()), isoParts.size(), b, c, n);
      },
      "ISO-8601 Duration format");
  check(isoFmt == "P1Y2M3DT4H5M6S", "ISO-8601 Duration 往返精确一致");
}

#if !defined(OFSL_SKIP_CRYPTO_SUITE)
void testOtpAndJoseSuite(const std::string& keyDir) {
  // 1. RFC 4226 Appendix D HOTP SHA-1 官方测试向量（secret = "12345678901234567890"）
  const std::uint8_t sha1Secret[20] = {
      '1','2','3','4','5','6','7','8','9','0','1','2','3','4','5','6','7','8','9','0'};
  const char* rfc4226Expected[10] = {
      "755224", "287082", "359152", "969429", "338314",
      "254676", "287922", "162583", "399871", "520489"};
  for (std::uint64_t ctr = 0ULL; ctr < 10ULL; ++ctr) {
    const std::string code = callStringApi(
        [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_crypto_hotp_generate(sha1Secret, 20U, ctr, 6U, OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA1, b, c, n);
        },
        "RFC 4226 HOTP generate");
    check(code == rfc4226Expected[ctr], "RFC 4226 HOTP 官方向量必须精确匹配");
  }
  std::int64_t matchedCounter = -1;
  expectOk(
      ofsn_crypto_hotp_verify(sha1Secret, 20U, "359152", 6U, 0ULL, 5U, 6U, OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA1, &matchedCounter),
      "HOTP verify 窗口命中");
  check(matchedCounter == 2LL, "HOTP verify 应返回命中计数 2");

  // 2. RFC 6238 Appendix B TOTP SHA1/SHA256/SHA512 官方 8 位测试向量（T=59s）
  const std::string sha256SecretStr = "12345678901234567890123456789012";
  const std::string sha512SecretStr = "1234567890123456789012345678901234567890123456789012345678901234";
  check(callStringApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_crypto_totp_generate(sha1Secret, 20U, 59ULL, 30U, 8U, OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA1, b, c, n);
        }, "TOTP SHA1 T=59") == "94287082", "RFC 6238 TOTP SHA1 T=59 必须为 94287082");
  check(callStringApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_crypto_totp_generate(
              reinterpret_cast<const std::uint8_t*>(sha256SecretStr.data()), sha256SecretStr.size(),
              59ULL, 30U, 8U, OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA256, b, c, n);
        }, "TOTP SHA256 T=59") == "46119246", "RFC 6238 TOTP SHA256 T=59 必须为 46119246");
  check(callStringApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_crypto_totp_generate(
              reinterpret_cast<const std::uint8_t*>(sha512SecretStr.data()), sha512SecretStr.size(),
              59ULL, 30U, 8U, OFSN_CRYPTO_OTP_OTP_HASH_ALGORITHM_SHA512, b, c, n);
        }, "TOTP SHA512 T=59") == "90693936", "RFC 6238 TOTP SHA512 T=59 必须为 90693936");

  // 3. crypto_jose: HS256 / RS256 / PS256 / ES256 (IEEE P1363 64B) / EdDSA 签名验签
  const std::string hmacKey = "ofsl-jose-test-hmac-secret-key-32bytes!";
  const std::string jwtClaims =
      "{\"iss\":\"https://issuer.test\",\"aud\":\"ofsl-app\",\"sub\":\"user-1\",\"nbf\":1700000000,\"exp\":1700003600}";
  const auto rsaPriv = readBinFile(keyDir + "/rsa_priv.der");
  const auto rsaPub = readBinFile(keyDir + "/rsa_pub.der");
  const auto ecPriv = readBinFile(keyDir + "/ec_priv.der");
  const auto ecPub = readBinFile(keyDir + "/ec_pub.der");
  const auto edPriv = readBinFile(keyDir + "/ed_priv.der");
  const auto edPub = readBinFile(keyDir + "/ed_pub.der");

  struct JoseAlgCase final {
    const char* alg;
    const std::uint8_t* signKey;
    std::size_t signKeyLen;
    const std::uint8_t* verifyKey;
    std::size_t verifyKeyLen;
    std::size_t expectedSigB64Len;
  };
  const JoseAlgCase algCases[] = {
      {"HS256", reinterpret_cast<const std::uint8_t*>(hmacKey.data()), hmacKey.size(),
       reinterpret_cast<const std::uint8_t*>(hmacKey.data()), hmacKey.size(), 43U},
      {"RS256", rsaPriv.data(), rsaPriv.size(), rsaPub.data(), rsaPub.size(), 0U},
      {"PS256", rsaPriv.data(), rsaPriv.size(), rsaPub.data(), rsaPub.size(), 0U},
      // ES256 IEEE P1363 64 字节 R||S 的无填充 Base64URL 精确为 86 字符
      {"ES256", ecPriv.data(), ecPriv.size(), ecPub.data(), ecPub.size(), 86U},
      // EdDSA Ed25519 64 字节签名的无填充 Base64URL 精确为 86 字符
      {"EdDSA", edPriv.data(), edPriv.size(), edPub.data(), edPub.size(), 86U},
  };

  std::string hsToken;
  for (const auto& ac : algCases) {
    const std::string jws = callStringApi(
        [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_crypto_jws_sign(
              ac.alg, std::strlen(ac.alg),
              "{\"typ\":\"JWT\"}", 13U,
              reinterpret_cast<const std::uint8_t*>(jwtClaims.data()), jwtClaims.size(),
              ac.signKey, ac.signKeyLen, b, c, n);
        },
        ac.alg);
    if (ac.expectedSigB64Len != 0U) {
      const auto lastDot = jws.rfind('.');
      check(lastDot != std::string::npos && (jws.size() - lastDot - 1U) == ac.expectedSigB64Len,
            "ES256/EdDSA/HS256 紧凑签名长度必须严格对齐 IEEE P1363 / 定长规范");
    }
    if (std::strcmp(ac.alg, "HS256") == 0) hsToken = jws;

    const std::string allowJson = std::string("[\"") + ac.alg + "\"]";
    const std::string verifyJson = callStringApi(
        [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_crypto_jws_verify(
              jws.data(), jws.size(),
              reinterpret_cast<const std::uint8_t*>(allowJson.data()), allowJson.size(),
              ac.verifyKey, ac.verifyKeyLen, b, c, n);
        },
        "JWS verify");
    check(verifyJson.find("\"valid\":true") != std::string::npos, "JWS 合法验签必须返回 valid=true");

    const std::string jwtOpts =
        "{\"allowedAlgorithms\":[\"" + std::string(ac.alg)
        + "\"],\"clockSkewSec\":30,\"expectedAudience\":\"ofsl-app\","
        "\"expectedIssuer\":\"https://issuer.test\",\"expectedSubject\":\"user-1\","
        "\"nowUnixSec\":\"1700001000\"}";
    const std::string jwtRes = callStringApi(
        [&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
          return ofsn_crypto_jwt_verify(
              jws.data(), jws.size(), ac.verifyKey, ac.verifyKeyLen,
              reinterpret_cast<const std::uint8_t*>(jwtOpts.data()), jwtOpts.size(), b, c, n);
        },
        "JWT verify");
    check(jwtRes.find("\"valid\":true") != std::string::npos, "JWT 声明验签必须返回 valid=true");
  }

  // 4. crypto_jose 全量安全红线负测
  std::uint8_t outBuf[4096]{};
  std::uint64_t outLen = 0U;
  const std::string allowHs = "[\"HS256\"]";

  // 4A. 永久拒绝 alg="none"（签与验双拦截）
  expectFail(ofsn_crypto_jws_sign("none", 4U, "{\"alg\":\"none\"}", 14U, u8p(jwtClaims), jwtClaims.size(), u8p(hmacKey), hmacKey.size(), outBuf, sizeof(outBuf), &outLen), "禁止 alg=none 签名");
  const std::string algNoneToken = b64UrlEncode("{\"alg\":\"none\"}") + "." + b64UrlEncode(jwtClaims) + ".";
  expectFail(ofsn_crypto_jws_verify(algNoneToken.data(), algNoneToken.size(), u8p(allowHs), allowHs.size(), u8p(hmacKey), hmacKey.size(), outBuf, sizeof(outBuf), &outLen), "禁止 alg=none 验签");

  // 4B. 拒绝 header 含 jku / x5u / jwk / x5c / crit / b64=false 注入（含 Minor #2）
  const char* forbiddenHeaders[] = {
      "{\"alg\":\"HS256\",\"jku\":\"https://evil.example/jwks.json\"}",
      "{\"alg\":\"HS256\",\"x5u\":\"https://evil.example/cert.pem\"}",
      "{\"alg\":\"HS256\",\"jwk\":{\"kty\":\"oct\"}}",
      "{\"alg\":\"HS256\",\"x5c\":[\"AAAA\"]}",
      "{\"alg\":\"HS256\",\"crit\":[\"exp\"]}",
      "{\"alg\":\"HS256\",\"b64\":false}",
  };
  for (const char* badHdr : forbiddenHeaders) {
    expectFail(ofsn_crypto_jws_sign("HS256", 5U, badHdr, std::strlen(badHdr), u8p(jwtClaims), jwtClaims.size(), u8p(hmacKey), hmacKey.size(), outBuf, sizeof(outBuf), &outLen), "禁止非法 header 签名注入");
    const std::string forged = b64UrlEncode(badHdr) + "." + b64UrlEncode(jwtClaims) + ".AAAA";
    expectFail(ofsn_crypto_jws_verify(forged.data(), forged.size(), u8p(allowHs), allowHs.size(), u8p(hmacKey), hmacKey.size(), outBuf, sizeof(outBuf), &outLen), "禁止非法 header 验签注入");
  }

  // 4B-2. 空指针非零长度入参安全返回 OFSN_ERR_NULL_PTR（M13）
  check(ofsn_crypto_jws_sign(nullptr, 5U, "", 0U, u8p(jwtClaims), jwtClaims.size(), u8p(hmacKey), hmacKey.size(), outBuf, sizeof(outBuf), &outLen) == OFSN_ERR_NULL_PTR, "jws_sign 空指针返回 NULL_PTR");
  check(ofsn_crypto_jws_verify(nullptr, 5U, u8p(allowHs), allowHs.size(), u8p(hmacKey), hmacKey.size(), outBuf, sizeof(outBuf), &outLen) == OFSN_ERR_NULL_PTR, "jws_verify 空指针返回 NULL_PTR");
  const std::string validOpts = "{\"allowedAlgorithms\":[\"HS256\"],\"clockSkewSec\":0,\"expectedAudience\":\"\",\"expectedIssuer\":\"\",\"expectedSubject\":\"\",\"nowUnixSec\":\"1700001000\"}";
  check(ofsn_crypto_jwt_verify(nullptr, 5U, u8p(hmacKey), hmacKey.size(), u8p(validOpts), validOpts.size(), outBuf, sizeof(outBuf), &outLen) == OFSN_ERR_NULL_PTR, "jwt_verify 空指针返回 NULL_PTR");

  // 4C. 拒绝公钥当 HMAC 密钥混淆攻击（RS256 SPKI 公钥喂给 HS256 签名/验签）
  expectFail(ofsn_crypto_jws_sign("HS256", 5U, "", 0U, u8p(jwtClaims), jwtClaims.size(), rsaPub.data(), rsaPub.size(), outBuf, sizeof(outBuf), &outLen), "拒绝 RSA 公钥用作 HS256 签名混淆");
  expectFail(ofsn_crypto_jws_verify(hsToken.data(), hsToken.size(), u8p(allowHs), allowHs.size(), rsaPub.data(), rsaPub.size(), outBuf, sizeof(outBuf), &outLen), "拒绝 RSA 公钥用作 HS256 验签混淆");

  // 4D. 拒绝白名单外算法
  const std::string allowRsOnly = "[\"RS256\"]";
  expectFail(ofsn_crypto_jws_verify(hsToken.data(), hsToken.size(), u8p(allowRsOnly), allowRsOnly.size(), u8p(hmacKey), hmacKey.size(), outBuf, sizeof(outBuf), &outLen), "拒绝白名单外算法");

  // 4E. 拒绝过期 / 未生效 / iss / aud 错配（严格 Canonical JSON 键字典序）
  const char* badJwtOpts[] = {
      "{\"allowedAlgorithms\":[\"HS256\"],\"clockSkewSec\":0,\"expectedAudience\":\"\",\"expectedIssuer\":\"\",\"expectedSubject\":\"\",\"nowUnixSec\":\"1700009999\"}",
      "{\"allowedAlgorithms\":[\"HS256\"],\"clockSkewSec\":0,\"expectedAudience\":\"\",\"expectedIssuer\":\"\",\"expectedSubject\":\"\",\"nowUnixSec\":\"1699990000\"}",
      "{\"allowedAlgorithms\":[\"HS256\"],\"clockSkewSec\":0,\"expectedAudience\":\"\",\"expectedIssuer\":\"https://other\",\"expectedSubject\":\"\",\"nowUnixSec\":\"1700001000\"}",
      "{\"allowedAlgorithms\":[\"HS256\"],\"clockSkewSec\":0,\"expectedAudience\":\"wrong-aud\",\"expectedIssuer\":\"\",\"expectedSubject\":\"\",\"nowUnixSec\":\"1700001000\"}",
  };
  for (const char* opt : badJwtOpts) {
    expectFail(ofsn_crypto_jwt_verify(hsToken.data(), hsToken.size(), u8p(hmacKey), hmacKey.size(), reinterpret_cast<const std::uint8_t*>(opt), std::strlen(opt), outBuf, sizeof(outBuf), &outLen), "JWT 声明错配必须拒绝");
  }

  // 4F. 拒绝严格 JSON 重复键（payload 含重复 sub 键）
  const std::string dupKeyPayload = "{\"sub\":\"guest\",\"sub\":\"admin\",\"exp\":1700003600}";
  const std::string dupJwt = callStringApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* n) {
    return ofsn_crypto_jws_sign("HS256", 5U, "", 0U, u8p(dupKeyPayload), dupKeyPayload.size(), u8p(hmacKey), hmacKey.size(), b, c, n);
  }, "签发含重复键 JWT 负测样本");
  expectFail(ofsn_crypto_jwt_verify(dupJwt.data(), dupJwt.size(), u8p(hmacKey), hmacKey.size(), u8p(validOpts), validOpts.size(), outBuf, sizeof(outBuf), &outLen), "JWT 严格 JSON 重复键必须拒绝");
}
#endif

}  // namespace

int main(int argc, char** argv) {
  testDecimalSuite();
  testCollectionsDeltaSuite();
  testTextUtilsCodecBinaryTimeSuite();
#if !defined(OFSL_SKIP_CRYPTO_SUITE)
  check(argc >= 2, "必须传入临时 DER 密钥目录路径");
  testOtpAndJoseSuite(argv[1]);
  std::puts("OFSTD_AND_CRYPTO_JOSE_NATIVE_SUITE_OK mode=full");
#else
  (void)argc;
  (void)argv;
  std::puts("OFSTD_AND_CRYPTO_JOSE_NATIVE_SUITE_OK mode=ofstd_asan");
#endif
  return 0;
}
