// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-06 安全回归测试：校验 config 模块 L0 代际句柄表防 UAF、双重释放、伪造句柄与槽位 ABA 复用。

#include "config_core.h"
#include "ofsn_status.h"

#include <cstdint>
#include <cstdio>
#include <string>

namespace {

int gFailures = 0;

void expect(bool cond, const char* msg) {
  if (!cond) {
    std::printf("FAIL[config_security]: %s\n", msg);
    ++gFailures;
  }
}

}  // namespace

int main() {
  using namespace ofsl::config;

  ofsn_config_t* cfg1 = nullptr;
  expect(create(&cfg1) == OFSN_OK && cfg1 != nullptr, "create 第一个 config 句柄应成功");

  // 写入最小配置源并查询
  ofsl::ofstd::CanonicalJsonValue req = ofsl::ofstd::CanonicalJsonValue::emptyObject();
  ofsl::ofstd::CanonicalJsonValue sourcesArr = ofsl::ofstd::CanonicalJsonValue::emptyArray();
  ofsl::ofstd::CanonicalJsonValue src = ofsl::ofstd::CanonicalJsonValue::emptyObject();
  const std::string rawJson = "{\"flag\":true}";
  ofsl::ofstd::ByteStorage rawBytes(
      reinterpret_cast<const std::uint8_t*>(rawJson.data()),
      reinterpret_cast<const std::uint8_t*>(rawJson.data()) + rawJson.size());
  src.setMember("data", ofsl::ofstd::CanonicalJsonValue::bytes(std::move(rawBytes)));
  src.setMember("name", ofsl::ofstd::CanonicalJsonValue::text("main"));
  sourcesArr.pushElement(std::move(src));
  req.setMember("sources", std::move(sourcesArr));

  expect(replace(std::chrono::steady_clock::now(), cfg1, req, 64U) == OFSN_OK,
         "replace 配置源应成功");

  std::int32_t boolOut = 0;
  expect(getBoolean(cfg1, "flag", 4U, &boolOut) == OFSN_OK && boolOut == 1,
         "有效代际句柄 getBoolean 应返回 true");

  // 释放后检验 UAF 与 double-free 均返回 NOT_INITIALIZED
  expect(dispose(cfg1) == OFSN_OK, "首次 dispose 应成功");
  expect(dispose(cfg1) == OFSN_ERR_NOT_INITIALIZED, "双重 dispose 必须返回 NOT_INITIALIZED");
  expect(has(cfg1, "flag", 4U, &boolOut) == OFSN_ERR_NOT_INITIALIZED,
         "释放后旧句柄 has() 必须返回 NOT_INITIALIZED");
  expect(getBoolean(cfg1, "flag", 4U, &boolOut) == OFSN_ERR_NOT_INITIALIZED,
         "释放后旧句柄 getBoolean() 必须返回 NOT_INITIALIZED");

  // 复用槽位创建新句柄：必须获得新代次身份，旧句柄不得命中新对象
  ofsn_config_t* cfg2 = nullptr;
  expect(create(&cfg2) == OFSN_OK && cfg2 != nullptr && cfg2 != cfg1,
         "复用槽位必须递增代次且与旧句柄不等");
  expect(has(cfg1, "flag", 4U, &boolOut) == OFSN_ERR_NOT_INITIALIZED,
         "槽位复用后旧句柄依然被代际拦截（防 ABA）");

  // 伪造裸指针拦截
  int stackDummy = 0;
  auto* forged = reinterpret_cast<ofsn_config_t*>(&stackDummy);
  expect(has(forged, "flag", 4U, &boolOut) == OFSN_ERR_NOT_INITIALIZED,
         "伪造裸指针传入 has() 必须安全拦截");
  expect(dispose(forged) == OFSN_ERR_NOT_INITIALIZED,
         "伪造裸指针传入 dispose() 必须安全拦截");

  expect(dispose(cfg2) == OFSN_OK, "清理 cfg2");
  std::printf(gFailures == 0 ? "CONFIG SECURITY TESTS PASSED\n" : "CONFIG SECURITY TESTS FAILED (%d)\n", gFailures);
  return gFailures == 0 ? 0 : 1;
}
