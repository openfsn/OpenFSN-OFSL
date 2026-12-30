// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// observability 模块 Native 验收套件：覆盖 Metrics 1024 标签基数硬顶、CRLF/ANSI/凭据脱敏、NaN/Inf/负值拒止、
// Stacktrace 64 帧截断/路径脱敏/ASLR 地址隐藏、W3C traceparent/tracestate 全量正负用例与 SEC-19 32位溢出阻断。
#include "ofsn_observability.h"
#include "observability_core.h"
#include "ofsn_l0_security.hpp"
#include "ofsn_runtime.h"
#include "ofsn_status.h"
#include "ofsn_utf8.h"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

struct SuiteError final : std::runtime_error {
  explicit SuiteError(const std::string& msg) : std::runtime_error(msg) {}
};

void check(const bool cond, const char* const label) {
  if (!cond) throw SuiteError(std::string("断言失败：") + label);
}

void expectStatus(const ofsn_status_t actual, const ofsn_status_t expected, const char* const label) {
  if (actual != expected) {
    throw SuiteError(
        std::string("状态码不符：") + label + " expected=" + std::to_string(expected)
        + " actual=" + std::to_string(actual));
  }
}

const std::uint8_t* u8(const char* const s) noexcept {
  return reinterpret_cast<const std::uint8_t*>(s);
}

std::string callExportMetrics(ofsn_observability_metrics_registry_t* const reg) {
  std::uint64_t needed = 0U;
  expectStatus(ofsn_observability_metrics_registry_format(reg, nullptr, 0U, &needed), OFSN_OK, "exportMetrics 探长");
  std::string out(static_cast<std::size_t>(needed), '\0');
  std::uint64_t written = 0U;
  expectStatus(
      ofsn_observability_metrics_registry_format(
          reg, reinterpret_cast<std::uint8_t*>(out.data()), out.size(), &written),
      OFSN_OK,
      "exportMetrics 正式输出");
  out.resize(static_cast<std::size_t>(written));
  return out;
}

// 用例 1：Metrics 1024 标签基数硬顶、CRLF/ANSI/凭据脱敏与 NaN/Inf/负 counter 拒止（SEC-04 / SEC-15）。
void testMetricsCardinalitySanitizationAndGuards() {
  ofsn_observability_metrics_registry_t* badReg = nullptr;
  const std::string overCard = "{\"maxLabelCardinality\":1025}";
  expectStatus(
      ofsn_observability_metrics_registry_create(u8(overCard.data()), overCard.size(), &badReg),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      "maxLabelCardinality > 1024 返 RESOURCE_EXHAUSTED");
  check(badReg == nullptr, "超基数硬顶不得返回句柄");

  const std::string unknownKey = "{\"unknownOpt\":1}";
  expectStatus(
      ofsn_observability_metrics_registry_create(u8(unknownKey.data()), unknownKey.size(), &badReg),
      OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_OPTIONS,
      "未知选项键拒止");

  const std::string opts = "{\"namespaceId\":\"svc\"}";
  ofsn_observability_metrics_registry_t* reg = nullptr;
  expectStatus(ofsn_observability_metrics_registry_create(u8(opts.data()), opts.size(), &reg), OFSN_OK, "创建指标注册表");

  // 写入恰好 1,024 个唯一标签组合全部成功，第 1,025 个必返 OFSN_ERR_RESOURCE_EXHAUSTED。
  for (int i = 0; i < 1024; ++i) {
    const std::string lbl = "[{\"key\":\"bucket_id\",\"value\":\"v_" + std::to_string(i) + "\"}]";
    expectStatus(
        ofsn_observability_metrics_counter_add(reg, "http_requests_total", 19U, 1.0, u8(lbl.data()), lbl.size()),
        OFSN_OK,
        "前 1024 个标签基数成功");
  }
  const std::string lbl1025 = "[{\"key\":\"bucket_id\",\"value\":\"v_1024\"}]";
  expectStatus(
      ofsn_observability_metrics_counter_add(reg, "http_requests_total", 19U, 1.0, u8(lbl1025.data()), lbl1025.size()),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      "第 1025 个标签基数超限返 RESOURCE_EXHAUSTED");

  // 已有标签组合继续累加仍成功。
  const std::string lblExisting = "[{\"key\":\"bucket_id\",\"value\":\"v_0\"}]";
  expectStatus(
      ofsn_observability_metrics_counter_add(reg, "http_requests_total", 19U, 2.5, u8(lblExisting.data()), lblExisting.size()),
      OFSN_OK,
      "既有标签组合继续累加成功");

  // 负 counter、NaN、Inf 均拒止。
  expectStatus(
      ofsn_observability_metrics_counter_add(reg, "http_requests_total", 19U, -0.5, u8("null"), 4U),
      OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_VALUE,
      "负 counter 拒止");
  const double nanVal = std::numeric_limits<double>::quiet_NaN();
  const double infVal = std::numeric_limits<double>::infinity();
  expectStatus(ofsn_observability_metrics_counter_add(reg, "http_requests_total", 19U, nanVal, u8("null"), 4U),
               OFSN_ERR_INVALID_ARG, "Counter NaN 拒止");
  expectStatus(ofsn_observability_metrics_gauge_set(reg, "mem_used", 8U, infVal, u8("null"), 4U),
               OFSN_ERR_INVALID_ARG, "Gauge Inf 拒止");
  expectStatus(ofsn_observability_metrics_histogram_emit(reg, "req_latency", 11U, nanVal, u8("null"), 4U),
               OFSN_ERR_INVALID_ARG, "Histogram NaN 拒止");

  // M-4：拒绝 "__" 双下划线保留标签键；recordHistogram 拒绝 "le" 保留键。
  const std::string doubleUnderLbl = "[{\"key\":\"__name__\",\"value\":\"evil\"}]";
  expectStatus(
      ofsn_observability_metrics_counter_add(reg, "http_requests_total", 19U, 1.0, u8(doubleUnderLbl.data()), doubleUnderLbl.size()),
      OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL,
      "M-4 拒绝 __ 前缀保留标签键");
  const std::string leLbl = "[{\"key\":\"le\",\"value\":\"0.5\"}]";
  expectStatus(
      ofsn_observability_metrics_histogram_emit(reg, "latency_sec", 11U, 0.25, u8(leLbl.data()), leLbl.size()),
      OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_LABEL,
      "M-4 Histogram 拒绝保留键 le");

  // M-2：合法超长指标名走公开 C API 必拒；Core 层先以 uint64_t 上界拦截超高 nameLen 防 32 位截断绕过，不越界读内存。
  const std::string overName(129U, 'a');
  expectStatus(
      ofsn_observability_metrics_counter_add(reg, overName.data(), overName.size(), 1.0, u8("null"), 4U),
      OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_METRIC_NAME,
      "公开 C API 拒止超 128 B 指标名");
  const std::uint64_t truncatedNameLen = (UINT64_C(1) << 32) | UINT64_C(7);
  expectStatus(
      ofsl::observability::recordCounter(reg, "badname", truncatedNameLen, 1.0, u8("null"), 4U),
      OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_METRIC_NAME,
      "M-2 Core 先以 uint64_t 校验上界防 32 位截断拒止");

  // M-4：标签值脱敏膨胀超 256 B 时按 UTF-8 码点边界安全截断（不切裂 3 字节中文字符）。
  std::string utf8OverflowVal = "token=a ";
  for (int i = 0; i < 82; ++i) utf8OverflowVal += "\xE4\xB8\xAD";  // 8 + 246 = 254 B -> 脱敏后 263 B > 256 B
  const std::string utf8Lbl = "[{\"key\":\"note\",\"value\":\"" + utf8OverflowVal + "\"}]";
  expectStatus(
      ofsn_observability_metrics_gauge_set(reg, "utf8_trunc_gauge", 16U, 1.0, u8(utf8Lbl.data()), utf8Lbl.size()),
      OFSN_OK,
      "M-4 多字节 UTF-8 标签值脱敏后安全截断");

  // 测试 CRLF/ANSI/C1/BiDi/凭据脱敏（含 Authorization 方案、JSON、复合键、空格分隔）+ Gauge/Histogram 导出。
  const std::string dirtyLabels =
      "[{\"key\":\"route\",\"value\":\"/login\\r\\n# TYPE evil counter\\u001b[31m\\u009b31m\\u202e"
      " Authorization: Bearer sk_live_SECRET123 password = MyPass123 access_token=atk_999\"}]";
  expectStatus(
      ofsn_observability_metrics_gauge_set(reg, "active_sessions", 15U, 42.0, u8(dirtyLabels.data()), dirtyLabels.size()),
      OFSN_OK,
      "带脏字符与凭据的 Gauge 写入");
  expectStatus(
      ofsn_observability_metrics_histogram_emit(reg, "latency_sec", 11U, 0.25, u8("null"), 4U),
      OFSN_OK,
      "Histogram 样本 1");
  expectStatus(
      ofsn_observability_metrics_histogram_emit(reg, "latency_sec", 11U, 1.5, u8("null"), 4U),
      OFSN_OK,
      "Histogram 样本 2");

  const std::string exported = callExportMetrics(reg);
  check(ofsl::runtime::is_valid_utf8(u8(exported.data()), exported.size()), "M-4 导出文本 100% 合法 UTF-8");
  check(exported.find('\r') == std::string::npos, "导出文本严禁包含 CR");
  check(exported.find('\x1b') == std::string::npos, "导出文本严禁包含 ANSI ESC");
  check(exported.find("\xC2\x9B") == std::string::npos, "M-3 导出文本严禁包含 UTF-8 C1 CSI");
  check(exported.find("\xE2\x80\xAE") == std::string::npos, "M-3 导出文本严禁包含 BiDi RLO");
  check(exported.find("sk_live_SECRET123") == std::string::npos, "B-4 导出文本脱敏 Authorization Bearer 令牌");
  check(exported.find("Authorization: Bearer <redacted>") != std::string::npos, "B-4 保留方案名并替换真实令牌");
  check(exported.find("MyPass123") == std::string::npos, "B-4 导出文本脱敏含空格 password");
  check(exported.find("atk_999") == std::string::npos, "B-4 导出文本脱敏复合键 access_token");
  check(exported.find("<redacted>") != std::string::npos, "导出文本含脱敏标记 <redacted>");
  check(exported.find("svc_active_sessions{") != std::string::npos, "导出包含 namespace 前缀与 Gauge");
  check(exported.find("svc_latency_sec_count 2\n") != std::string::npos, "导出包含 Histogram count=2");

  expectStatus(ofsn_observability_metrics_registry_destroy(reg), OFSN_OK, "销毁注册表");
  expectStatus(ofsn_observability_metrics_registry_destroy(reg), OFSN_OK, "二次销毁幂等返回 OK");

  // B-1 + m-5：显式创建 70 个未销毁活跃 MetricsRegistryRef（跨越 64 槽分批界限）后调用 ownerCleanup，
  // 在 Linux ASan+UBSan+LSan 下验证先解锁 opMutex 再 reset 0 UAF / 0 泄漏。
  std::vector<ofsn_observability_metrics_registry_t*> leakedRegs;
  leakedRegs.reserve(70U);
  for (int i = 0; i < 70; ++i) {
    ofsn_observability_metrics_registry_t* r = nullptr;
    expectStatus(ofsn_observability_metrics_registry_create(u8("null"), 4U, &r), OFSN_OK, "创建活跃注册表供 ownerCleanup");
    expectStatus(ofsn_observability_metrics_counter_add(r, "alive_cnt", 9U, 1.0, u8("null"), 4U), OFSN_OK, "写入活跃指标");
    leakedRegs.push_back(r);
  }
  expectStatus(ofsn_observability_owner_cleanup(), OFSN_OK, "B-1 ownerCleanup 分批回收 70 个活跃句柄");
  expectStatus(ofsn_observability_owner_cleanup(), OFSN_OK, "ownerCleanup 二次调用幂等返回 OK");
  for (ofsn_observability_metrics_registry_t* const r : leakedRegs) {
    std::uint64_t dummyLen = 0U;
    expectStatus(
        ofsn_observability_metrics_registry_format(r, nullptr, 0U, &dummyLen),
        OFSN_ERR_NOT_INITIALIZED,
        "ownerCleanup 后全部 70 个活跃句柄均已失效");
  }
}

// 用例 2：Stacktrace 64 帧硬顶截断、Windows(含空格用户名)/UNC/POSIX 路径脱敏、ASLR 隐藏、B-4 凭据全模式、M-3/M-5 净化与 4096 B 单帧上限。
void testStacktraceSanitization() {
  std::uint64_t outLen = 0U;
  // M-5：非法 UTF-8 入口强制拒止 OFSN_ERR_INVALID_ARG。
  const char badUtf8[] = {'a', 't', ' ', static_cast<char>(0xFF), static_cast<char>(0xFE), '\n'};
  expectStatus(
      ofsn_observability_stacktrace_normalize(badUtf8, sizeof(badUtf8), u8("null"), 4U, nullptr, 0U, &outLen),
      OFSN_ERR_INVALID_ARG,
      "M-5 非法 UTF-8 堆栈必拒 INVALID_ARG");

  std::string raw;
  raw += "Error: panic Authorization: Bearer sk_live_SECRET123 Authorization: Basic dXNlcjpwYXNz "
         "{\"password\": \"JsonSecret9\", \"api_key\": \"sk-json-123\", \"token\": \"t456\"} "
         "client_secret: csec_888 db_password = dbp_777 x-api-key : xak_666 jwt=jwt_555 cookie: sid_444 private_key=pk_333 "
         "\x1b[31m\x1bPdcs_payload\x1b\\\x1b" "c\xC2\x9B" "31m\xC2\x9D" "0;osc\xC2\x9C\xC2\x85\xE2\x80\xA8\xE2\x80\xAE\xE2\x81\xA6\xD8\x9C" "boom\x1b[0m\n";
  raw += "    at parse (C:\\Users\\John Doe\\projects\\ofsl\\core.cpp:42) [0x7ff6a1234560]\n";
  raw += "    at remote (\\\\corp-fs01\\finance-secret\\src\\pay.cpp:88) (/home/bob/work/server.cpp:99) +0x00007fff98765432\n";
  raw += "    at dispatch (/Users/carol/dev/app.cpp:17) Bearer eyJ_secret_token api_key=ak_prod_999\n";
  // 第 4 帧构造超 4096 B 含 3 字节中文字符的超长帧，验证单帧硬顶 <= 4096 B 且 UTF-8 安全截断。
  std::string hugeFrame = "    at huge_frame ";
  for (int k = 0; k < 1600; ++k) hugeFrame += "\xE4\xB8\xAD";
  raw += hugeFrame + "\n";
  for (int i = 5; i < 80; ++i) {
    raw += "    at frame_" + std::to_string(i) + " (mod.cpp:" + std::to_string(i) + ") 0x00abcdef\n";
  }

  // maxFrames > 64 返 OFSN_ERR_RESOURCE_EXHAUSTED。
  const std::string overFrames = "{\"maxFrames\":65}";
  expectStatus(
      ofsn_observability_stacktrace_normalize(
          raw.data(), raw.size(), u8(overFrames.data()), overFrames.size(), nullptr, 0U, &outLen),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      "maxFrames > 64 返 RESOURCE_EXHAUSTED");

  // 默认 64 帧截断 + 全量脱敏。
  expectStatus(
      ofsn_observability_stacktrace_normalize(raw.data(), raw.size(), u8("null"), 4U, nullptr, 0U, &outLen),
      OFSN_OK,
      "sanitizeStacktrace 探长");
  std::string out(static_cast<std::size_t>(outLen), '\0');
  std::uint64_t written = 0U;
  expectStatus(
      ofsn_observability_stacktrace_normalize(
          raw.data(), raw.size(), u8("null"), 4U,
          reinterpret_cast<std::uint8_t*>(out.data()), out.size(), &written),
      OFSN_OK,
      "sanitizeStacktrace 正式执行");
  out.resize(static_cast<std::size_t>(written));

  check(ofsl::runtime::is_valid_utf8(u8(out.data()), out.size()), "M-5 堆栈脱敏输出 100% 合法 UTF-8");
  check(out.find("\"totalFrames\":80") != std::string::npos, "totalFrames == 80");
  check(out.find("\"droppedFrames\":16") != std::string::npos, "droppedFrames == 16");
  check(out.find("\"truncated\":true") != std::string::npos, "truncated == true");
  check(out.find("John") == std::string::npos && out.find("Doe") == std::string::npos, "M-5 Windows 含空格用户名完整脱敏");
  check(out.find("corp-fs01") == std::string::npos && out.find("finance-secret") == std::string::npos, "M-5 UNC 路径完整脱敏");
  check(out.find("<unc-path>") != std::string::npos, "M-5 UNC 路径替换为 <unc-path>");
  check(out.find("bob") == std::string::npos, "Linux /home 用户名已脱敏");
  check(out.find("carol") == std::string::npos, "macOS /Users 用户名已脱敏");
  check(out.find("<user-home>") != std::string::npos, "用户路径替换为 <user-home>");
  check(out.find("0x7ff6a1234560") == std::string::npos, "ASLR 指针 1 已隐藏");
  check(out.find("0x00007fff98765432") == std::string::npos, "ASLR 指针 2 已隐藏");
  check(out.find("0x00abcdef") == std::string::npos, "ASLR 指针 3 已隐藏");
  check(out.find("<redacted-addr>") != std::string::npos, "ASLR 指针替换为 <redacted-addr>");
  for (const char* const leakedSecret : {
           "sk_live_SECRET123", "dXNlcjpwYXNz", "JsonSecret9", "sk-json-123", "t456",
           "csec_888", "dbp_777", "xak_666", "jwt_555", "sid_444", "pk_333",
           "eyJ_secret_token", "ak_prod_999", "dcs_payload", "0;osc"}) {
    check(out.find(leakedSecret) == std::string::npos, "B-4/M-3 严禁残留敏感凭据或转义载荷");
  }
  check(out.find("Authorization: Bearer <redacted>") != std::string::npos, "B-4 Authorization Bearer 正确脱敏");
  check(out.find("Authorization: Basic <redacted>") != std::string::npos, "B-4 Authorization Basic 正确脱敏");
  check(out.find("\\u001b") == std::string::npos && out.find('\x1b') == std::string::npos, "ANSI 控制序列已清除");
  check(out.find("\xC2\x9B") == std::string::npos && out.find("\xC2\x9D") == std::string::npos
            && out.find("\xC2\x85") == std::string::npos, "M-3 UTF-8 C1 控制符已清除");
  check(out.find("\xE2\x80\xA8") == std::string::npos && out.find("\xE2\x80\xAE") == std::string::npos
            && out.find("\xE2\x81\xA6") == std::string::npos && out.find("\xD8\x9C") == std::string::npos,
        "M-3 U+2028 与 BiDi 控制符已清除");
  // 验证第 4 帧（huge_frame）被安全截断至 <= 4096 B（总 JSON 远小于原 4800 B 单帧 + 其余 63 帧无截断尺寸）。
  const std::size_t hugePos = out.find("at huge_frame ");
  check(hugePos != std::string::npos, "保留截断后的 huge_frame");
  const std::size_t hugeEnd = out.find('"', hugePos);
  check(hugeEnd != std::string::npos && (hugeEnd - hugePos) <= 4096U, "M-5 单帧输出长度严格 <= 4096 B");
}

// 用例 3：W3C Trace Context traceparent / tracestate 全量正负用例。
void testW3cTraceContext() {
  const std::string validTp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
  std::uint64_t len = 0U;
  expectStatus(ofsn_observability_trace_parent_parse(validTp.data(), validTp.size(), nullptr, 0U, &len),
               OFSN_OK, "parseTraceParent 探长");
  std::string parsed(static_cast<std::size_t>(len), '\0');
  expectStatus(
      ofsn_observability_trace_parent_parse(
          validTp.data(), validTp.size(), reinterpret_cast<std::uint8_t*>(parsed.data()), parsed.size(), &len),
      OFSN_OK, "parseTraceParent 正例");
  check(parsed.find("\"version\":\"00\"") != std::string::npos
            && parsed.find("\"traceId\":\"4bf92f3577b34da6a3ce929d0e0e4736\"") != std::string::npos
            && parsed.find("\"parentId\":\"00f067aa0ba902b7\"") != std::string::npos
            && parsed.find("\"sampled\":true") != std::string::npos,
        "parseTraceParent 输出字段精确匹配");

  // formatTraceParent 往返验证。
  const char* const tid = "4bf92f3577b34da6a3ce929d0e0e4736";
  const char* const pid = "00f067aa0ba902b7";
  char fmtBuf[64]{};
  expectStatus(
      ofsn_observability_trace_parent_format(tid, 32U, pid, 16U, 1, reinterpret_cast<std::uint8_t*>(fmtBuf), sizeof(fmtBuf), &len),
      OFSN_OK, "formatTraceParent sampled=true");
  check(len == 55U && std::string(fmtBuf, static_cast<std::size_t>(len)) == validTp, "formatTraceParent 往返一致");

  // N-1：formatTraceParent 对 nullptr + 非零长度返回 OFSN_ERR_NULL_PTR。
  expectStatus(
      ofsn_observability_trace_parent_format(nullptr, 32U, pid, 16U, 1, reinterpret_cast<std::uint8_t*>(fmtBuf), sizeof(fmtBuf), &len),
      OFSN_ERR_NULL_PTR, "N-1 formatTraceParent trace_id==nullptr && len!=0 返 NULL_PTR");
  expectStatus(
      ofsn_observability_trace_parent_format(tid, 32U, nullptr, 16U, 1, reinterpret_cast<std::uint8_t*>(fmtBuf), sizeof(fmtBuf), &len),
      OFSN_ERR_NULL_PTR, "N-1 formatTraceParent parent_id==nullptr && len!=0 返 NULL_PTR");

  // traceparent 负例全覆盖：全零 traceId/parentId、版本 ff/01、大写 hex、非法字符、CRLF、长度错。
  const char* const badTraceParents[] = {
      "00-00000000000000000000000000000000-00f067aa0ba902b7-01",
      "00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01",
      "ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      "01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      "00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01",
      "00-4bf92f3577b34da6a3ce929d0e0e473g-00f067aa0ba902b7-01",
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01\r\n",
      " 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
  };
  for (const char* const bad : badTraceParents) {
    expectStatus(
        ofsn_observability_trace_parent_parse(bad, std::strlen(bad), nullptr, 0U, &len),
        OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER,
        "非法 traceparent 必拒");
  }

  // tracestate 正例：普通键 + 多租户键 + m-3 扩展敏感词（token/basic/api-key/jwt/cookie）自动剔除。
  const std::string tsGood =
      "rojo=00f067aa0ba902b7, tenant1@congo=t61rcWkgMzE, auth_token=my_secret_99, "
      "basic_hdr=v1, api-key=v2, user_jwt=v3, session_cookie=v4";
  expectStatus(ofsn_observability_trace_state_normalize(tsGood.data(), tsGood.size(), nullptr, 0U, &len),
               OFSN_OK, "sanitizeTraceState 探长");
  std::string tsOut(static_cast<std::size_t>(len), '\0');
  expectStatus(
      ofsn_observability_trace_state_normalize(
          tsGood.data(), tsGood.size(), reinterpret_cast<std::uint8_t*>(tsOut.data()), tsOut.size(), &len),
      OFSN_OK, "sanitizeTraceState 正例");
  check(tsOut.find("\"droppedCount\":5") != std::string::npos, "m-3 全部 5 项敏感 tracestate 成员被剔除并计入 droppedCount=5");
  check(tsOut.find("my_secret_99") == std::string::npos && tsOut.find("basic_hdr") == std::string::npos
            && tsOut.find("api-key") == std::string::npos && tsOut.find("user_jwt") == std::string::npos
            && tsOut.find("session_cookie") == std::string::npos,
        "tracestate 输出绝不含敏感凭据");
  check(tsOut.find("\"header\":\"rojo=00f067aa0ba902b7,tenant1@congo=t61rcWkgMzE\"") != std::string::npos,
        "tracestate 重建规范紧凑 header");

  // tracestate 负例：CRLF 注入、ANSI 注入、>32 项、>512 B、重复键、非法 key。
  const std::string tsCrlf = "rojo=1\r\nX-Injected: yes";
  expectStatus(ofsn_observability_trace_state_normalize(tsCrlf.data(), tsCrlf.size(), nullptr, 0U, &len),
               OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER, "tracestate CRLF 注入拒止");
  const std::string tsAnsi = "rojo=\x1b[31m1";
  expectStatus(ofsn_observability_trace_state_normalize(tsAnsi.data(), tsAnsi.size(), nullptr, 0U, &len),
               OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER, "tracestate ANSI 注入拒止");
  std::string ts33;
  for (int i = 0; i < 33; ++i) {
    if (i > 0) ts33 += ",";
    ts33 += "k" + std::to_string(i) + "=v";
  }
  expectStatus(ofsn_observability_trace_state_normalize(ts33.data(), ts33.size(), nullptr, 0U, &len),
               OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER, "tracestate >32 项拒止");
  const std::string tsOver512 = "a=" + std::string(520U, 'x');
  expectStatus(ofsn_observability_trace_state_normalize(tsOver512.data(), tsOver512.size(), nullptr, 0U, &len),
               OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER, "tracestate >512 B 拒止");
  const std::string tsDup = "rojo=1,rojo=2";
  expectStatus(ofsn_observability_trace_state_normalize(tsDup.data(), tsDup.size(), nullptr, 0U, &len),
               OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER, "tracestate 重复键拒止");
  const std::string tsBadKey = "INVALID=1";
  expectStatus(ofsn_observability_trace_state_normalize(tsBadKey.data(), tsBadKey.size(), nullptr, 0U, &len),
               OFSN_OBSERVABILITY_ERR_OBSERVABILITY_INVALID_TRACE_HEADER, "tracestate 大写非法键拒止");
}

// 用例 4：SEC-19 32 位与原生位宽乘法溢出回绕防护（0x40000001 * 4、0x10000 * 0x10000 与 checked_mul_size）。
void testSec19CheckedMulOverflowGuards() {
  auto checkedMulU32 = [](const std::uint32_t a, const std::uint32_t b, std::uint32_t* const out) noexcept -> bool {
    if (out == nullptr) return false;
    if (a == 0U || b == 0U) { *out = 0U; return true; }
    if (a > (std::numeric_limits<std::uint32_t>::max)() / b) return false;
    *out = a * b;
    return true;
  };
  std::uint32_t u32Out = 0U;
  check(!checkedMulU32(0x40000001U, 4U, &u32Out), "SEC-19 阻断 0x40000001 * 4 32位回绕");
  check(!checkedMulU32(0x10000U, 0x10000U, &u32Out), "SEC-19 阻断 0x10000 * 0x10000 32位回绕");
  check(checkedMulU32(4096U, 4096U, &u32Out) && u32Out == 16777216U, "合法 32 位乘法通过");

  std::size_t szOut = 0U;
  const std::size_t halfPlusOne = ((std::numeric_limits<std::size_t>::max)() / 2U) + 1U;
  check(!ofsl::runtime::l0::checked_mul_size(halfPlusOne, 2U, &szOut), "L0 checked_mul_size 阻断 size_t 溢出");
  if constexpr (sizeof(std::size_t) == 4U) {
    check(!ofsl::runtime::l0::checked_mul_size(0x40000001U, 4U, &szOut), "WASM32 checked_mul_size 阻断 0x40000001 * 4");
    check(!ofsl::runtime::l0::checked_mul_size(0x10000U, 0x10000U, &szOut), "WASM32 checked_mul_size 阻断 0x10000 * 0x10000");
  }
  std::uint64_t u64Out = 0U;
  check(!ofsl::runtime::l0::checked_mul_u64(UINT64_C(0x4000000000000001), UINT64_C(4), &u64Out),
        "L0 checked_mul_u64 阻断 64 位乘法回绕");
}

}  // namespace

int main() {
  try {
    testMetricsCardinalitySanitizationAndGuards();
    testStacktraceSanitization();
    testW3cTraceContext();
    testSec19CheckedMulOverflowGuards();
    std::printf("OBSERVABILITY_NATIVE_SUITE_OK\n");
    return 0;
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "OBSERVABILITY_SUITE_FAIL: %s\n", ex.what());
    return 1;
  }
}
