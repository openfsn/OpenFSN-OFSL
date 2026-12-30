// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// cache 模块 Native 验收与并发压测套件：覆盖 SEC-17 硬限、LRU 精确驱逐与 secure_zero 清零、TTL 惰性过期、
// 未知 JSON 键拒止、两阶段探长零副作用、managed_r1/legacy_literal 强租户隔离与 8 线程 x 200 轮并发压测。
#include "ofsn_cache.h"
#include "cache_core.h"
#include "cache_internal.hpp"
#include "ofsn_authority.h"
#include "ofsn_authority_internal.hpp"
#include "ofsn_authority_state.hpp"
#include "ofsn_context.h"
#include "ofsn_policy.h"
#include "ofsn_policy_json.hpp"
#include "ofsn_policy_state.hpp"
#include "ofsn_runtime.h"
#include "ofsn_status.h"

#include <array>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#if defined(_WIN32)
#include <windows.h>
#endif

namespace {

using Token = std::array<std::uint8_t, 32>;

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

std::string readEnvVar(const char* const name) {
#if defined(_WIN32)
  char buf[256]{};
  const DWORD n = GetEnvironmentVariableA(name, buf, static_cast<DWORD>(sizeof(buf)));
  return (n > 0U && n < sizeof(buf)) ? std::string(buf, n) : std::string{};
#else
  const char* const v = std::getenv(name);
  return v != nullptr ? std::string(v) : std::string{};
#endif
}

std::uint64_t wallNowMs() {
  const auto now = std::chrono::system_clock::now().time_since_epoch();
  return static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(now).count());
}

struct LegacyCtxGuard final {
  ofsn_context_t* ctx = nullptr;
  explicit LegacyCtxGuard(const std::string& permsJson) {
    expectStatus(
        ofsn_context_create_from_json(u8(permsJson.data()), permsJson.size(), &ctx),
        OFSN_OK,
        "创建 legacy_literal Context");
  }
  ~LegacyCtxGuard() {
    if (ctx != nullptr) {
      static_cast<void>(ofsn_context_destroy(ctx));
      ctx = nullptr;
    }
  }
  ofsn_context_t* get() const noexcept { return ctx; }
};

std::string callGetJson(const ofsn_context_t* const ctx, ofsn_cache_t* const cache, const std::string& key) {
  std::uint64_t needed = 0U;
  expectStatus(
      ofsn_cache_get(ctx, cache, key.data(), key.size(), nullptr, 0U, &needed),
      OFSN_OK,
      "get 尺寸探测");
  std::string buf(static_cast<std::size_t>(needed), '\0');
  std::uint64_t written = 0U;
  expectStatus(
      ofsn_cache_get(
          ctx, cache, key.data(), key.size(),
          reinterpret_cast<std::uint8_t*>(buf.data()), buf.size(), &written),
      OFSN_OK,
      "get 正式读取");
  buf.resize(static_cast<std::size_t>(written));
  return buf;
}

std::string callStatsJson(const ofsn_context_t* const ctx, ofsn_cache_t* const cache) {
  std::uint64_t needed = 0U;
  expectStatus(ofsn_cache_stat(ctx, cache, nullptr, 0U, &needed), OFSN_OK, "stats 尺寸探测");
  std::string buf(static_cast<std::size_t>(needed), '\0');
  std::uint64_t written = 0U;
  expectStatus(
      ofsn_cache_stat(ctx, cache, reinterpret_cast<std::uint8_t*>(buf.data()), buf.size(), &written),
      OFSN_OK,
      "stats 正式读取");
  buf.resize(static_cast<std::size_t>(written));
  return buf;
}

// 用例 1：SEC-17 硬上限（10,000 条 / 64 MiB）与未知 JSON 键拒止。
void testHardLimitsAndStrictJson() {
  LegacyCtxGuard ctx("[\"cache.access\",\"cache.tenant.alice\",\"cache.runtime.rt-1\"]");
  ofsn_cache_t* handle = nullptr;

  const std::string overEntries =
      "{\"namespaceId\":\"ns\",\"principalId\":\"alice\",\"runtimeId\":\"rt-1\",\"maxEntries\":10001}";
  expectStatus(
      ofsn_cache_open(ctx.get(), u8(overEntries.data()), overEntries.size(), &handle),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      "maxEntries > 10000 返 RESOURCE_EXHAUSTED");
  check(handle == nullptr, "超限 open 不得返回句柄");

  const std::string overBytes =
      "{\"namespaceId\":\"ns\",\"principalId\":\"alice\",\"runtimeId\":\"rt-1\",\"maxBytes\":\"67108865\"}";
  expectStatus(
      ofsn_cache_open(ctx.get(), u8(overBytes.data()), overBytes.size(), &handle),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      "maxBytes > 64MiB 返 RESOURCE_EXHAUSTED");

  const std::string unknownKey =
      "{\"namespaceId\":\"ns\",\"principalId\":\"alice\",\"runtimeId\":\"rt-1\",\"unexpected\":1}";
  expectStatus(
      ofsn_cache_open(ctx.get(), u8(unknownKey.data()), unknownKey.size(), &handle),
      OFSN_ERR_INVALID_ARG,
      "未知 JSON 键拒止");

  const std::string dupKey =
      "{\"namespaceId\":\"ns\",\"namespaceId\":\"ns2\",\"principalId\":\"alice\",\"runtimeId\":\"rt-1\"}";
  expectStatus(
      ofsn_cache_open(ctx.get(), u8(dupKey.data()), dupKey.size(), &handle),
      OFSN_ERR_INVALID_ARG,
      "重复 JSON 键拒止");

  const std::string zeroEntries =
      "{\"namespaceId\":\"ns\",\"principalId\":\"alice\",\"runtimeId\":\"rt-1\",\"maxEntries\":0}";
  expectStatus(
      ofsn_cache_open(ctx.get(), u8(zeroEntries.data()), zeroEntries.size(), &handle),
      OFSN_CACHE_ERR_CACHE_OPTIONS_INVALID,
      "maxEntries == 0 拒止");

  // 打开合法小预算实例，测试单条值超出实例 maxBytes 返 OFSN_ERR_RESOURCE_EXHAUSTED。
  const std::string smallOpts =
      "{\"namespaceId\":\"ns\",\"principalId\":\"alice\",\"runtimeId\":\"rt-1\",\"maxEntries\":4,\"maxBytes\":\"16\"}";
  expectStatus(ofsn_cache_open(ctx.get(), u8(smallOpts.data()), smallOpts.size(), &handle), OFSN_OK, "打开小预算缓存");
  const std::vector<std::uint8_t> tooLarge(17U, 0xABU);
  expectStatus(
      ofsn_cache_set(ctx.get(), handle, "big", 3U, tooLarge.data(), tooLarge.size(), u8("null"), 4U),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      "单条值超实例 maxBytes 返 RESOURCE_EXHAUSTED");

  // M-2：WASM32/64 位长度截断防护：合法超长缓冲走公开 C API 必拒；Core 层先以 uint64_t 上界拦截超高 32 位长度绝不截断放行或越界读内存。
  const std::string overKey(1025U, 'k');
  expectStatus(
      ofsn_cache_set(ctx.get(), handle, overKey.data(), overKey.size(), tooLarge.data(), 1U, u8("null"), 4U),
      OFSN_CACHE_ERR_CACHE_KEY_INVALID,
      "公开 C API 拒止超 1024 B key");
  const std::uint64_t truncatedKeyLen = (UINT64_C(1) << 32) | UINT64_C(3);
  expectStatus(
      ofsl::cache::set(ctx.get(), handle, "big", truncatedKeyLen, tooLarge.data(), 1U, u8("null"), 4U),
      OFSN_CACHE_ERR_CACHE_KEY_INVALID,
      "M-2 Core 先以 uint64_t 校验上界防 32 位截断拒止");

  expectStatus(ofsn_cache_close(ctx.get(), handle), OFSN_OK, "关闭小预算缓存");
  expectStatus(ofsn_cache_close(ctx.get(), handle), OFSN_OK, "重复关闭幂等返回 OK");
  std::int32_t existsFlag = 1;
  expectStatus(
      ofsn_cache_exists(ctx.get(), handle, "big", 3U, &existsFlag),
      OFSN_ERR_NOT_INITIALIZED,
      "关闭后旧句柄访问防 ABA/UAF");
}

// 用例 1B：M-1 内存账本全程计入 keyLen + valueLen（10,000 条 1024B 键 + 0B 值绝不突破 maxBytes）。
void testKeyLenMemoryAccounting() {
  LegacyCtxGuard ctx("[\"cache.access\",\"cache.tenant.acct\",\"cache.runtime.rt-acct\"]");
  const std::string opts =
      "{\"namespaceId\":\"acct\",\"principalId\":\"acct\",\"runtimeId\":\"rt-acct\",\"maxEntries\":10000,\"maxBytes\":\"16384\"}";
  ofsn_cache_t* cache = nullptr;
  expectStatus(ofsn_cache_open(ctx.get(), u8(opts.data()), opts.size(), &cache), OFSN_OK, "打开账本测试缓存");

  // 10,000 条 keyLen=1024, valueLen=0，maxBytes=16384 -> 最多同时保留 16 条，usedBytes 恒 <= 16384。
  for (int i = 0; i < 10000; ++i) {
    std::string k = "key-" + std::to_string(i) + "-";
    k.append(1024U - k.size(), 'a');
    expectStatus(
        ofsn_cache_set(ctx.get(), cache, k.data(), k.size(), nullptr, 0U, u8("null"), 4U),
        OFSN_OK,
        "写入 1024B 空值键");
  }
  const std::string stJson = callStatsJson(ctx.get(), cache);
  check(stJson.find("\"entries\":\"16\"") != std::string::npos, "M-1 10000 条 1024B 键仅保留 16 条");
  check(stJson.find("\"usedBytes\":\"16384\"") != std::string::npos, "M-1 usedBytes 精确等于 16384 (计入 keyLen)");
  check(stJson.find("\"evictions\":\"9984\"") != std::string::npos, "M-1 精确驱逐 9984 条防超 maxBytes");

  // 单条 keyLen(1024) + valueLen(0) 超小 maxBytes(512) 必拒 RESOURCE_EXHAUSTED。
  const std::string tinyOpts =
      "{\"namespaceId\":\"acct\",\"principalId\":\"acct\",\"runtimeId\":\"rt-acct\",\"maxEntries\":10,\"maxBytes\":\"512\"}";
  ofsn_cache_t* tinyCache = nullptr;
  expectStatus(ofsn_cache_open(ctx.get(), u8(tinyOpts.data()), tinyOpts.size(), &tinyCache), OFSN_OK, "打开 512B 缓存");
  std::string longKey(600U, 'k');
  expectStatus(
      ofsn_cache_set(ctx.get(), tinyCache, longKey.data(), longKey.size(), nullptr, 0U, u8("null"), 4U),
      OFSN_ERR_RESOURCE_EXHAUSTED,
      "M-1 keyLen 超 maxBytes 直接拒止");

  expectStatus(ofsn_cache_close(ctx.get(), tinyCache), OFSN_OK, "关闭 512B 缓存");
  expectStatus(ofsn_cache_close(ctx.get(), cache), OFSN_OK, "关闭账本测试缓存");
}

// 用例 2：O(1) LRU 精确驱逐、驱逐后敏感字节 L0 secure_zero 清零验证、TTL 惰性过期与两阶段探长零副作用。
void testLruSecureZeroTtlAndZeroSideEffectProbe() {
  // 2A：白盒直接断言 CacheLruTable::eraseAndScrub 驱逐前对原敏感值字节逐字节清零（SEC-35）。
  {
    ofsl::cache::detail::CacheLruTable tbl;
    auto* const entry = new ofsl::cache::detail::CacheEntry();
    entry->key = new char[4]{'s', 'e', 'c', '1'};
    entry->keyLen = 4U;
    entry->hash = ofsl::cache::detail::fnv1aHash64("sec1", 4U);
    entry->value = new std::uint8_t[32];
    std::memset(entry->value, 0xA5, 32U);
    entry->valueLen = 32U;
    check(tbl.insertNew(entry), "白盒插入敏感缓存条目");

    struct ScrubProbe final {
      bool invoked = false;
      bool allZero = true;
      std::size_t len = 0U;
    } probe{};

    const bool erased = tbl.eraseAndScrub(
        entry,
        [](void* const ctx, const std::uint8_t* const ptr, const std::size_t byteLen) noexcept {
          auto* const st = static_cast<ScrubProbe*>(ctx);
          st->invoked = true;
          st->len = byteLen;
          for (std::size_t i = 0U; i < byteLen; ++i) {
            if (ptr[i] != 0U) st->allZero = false;
          }
        },
        &probe);
    check(erased && probe.invoked && probe.len == 32U && probe.allZero, "驱逐前敏感值字节已 100% secure_zero 清零");
  }

  // 2B：黑盒 C ABI 验证 LRU 精确驱逐、两阶段探长零副作用与 TTL 过期。
  LegacyCtxGuard ctx("[\"cache.access\",\"cache.tenant.alice\",\"cache.runtime.rt-lru\"]");
  const std::string opts =
      "{\"namespaceId\":\"lru-ns\",\"principalId\":\"alice\",\"runtimeId\":\"rt-lru\",\"maxEntries\":3,\"maxBytes\":\"1024\"}";
  ofsn_cache_t* cache = nullptr;
  expectStatus(ofsn_cache_open(ctx.get(), u8(opts.data()), opts.size(), &cache), OFSN_OK, "打开 LRU 缓存");

  const std::uint8_t v1[] = {'v', 'a', 'l', '1'};
  const std::uint8_t v2[] = {'v', 'a', 'l', '2'};
  const std::uint8_t v3[] = {'v', 'a', 'l', '3'};
  const std::uint8_t v4[] = {'v', 'a', 'l', '4'};
  expectStatus(ofsn_cache_set(ctx.get(), cache, "k1", 2U, v1, sizeof(v1), u8("null"), 4U), OFSN_OK, "写入 k1");
  expectStatus(ofsn_cache_set(ctx.get(), cache, "k2", 2U, v2, sizeof(v2), u8("null"), 4U), OFSN_OK, "写入 k2");
  expectStatus(ofsn_cache_set(ctx.get(), cache, "k3", 2U, v3, sizeof(v3), u8("null"), 4U), OFSN_OK, "写入 k3");

  // 多次两阶段探长与过小缓冲调用均不得修改 hits/misses 或 LRU 顺序。
  for (int i = 0; i < 3; ++i) {
    std::uint64_t probeLen = 0U;
    expectStatus(ofsn_cache_get(ctx.get(), cache, "k1", 2U, nullptr, 0U, &probeLen), OFSN_OK, "探长 k1");
    check(probeLen > 10U, "探长返回有效 JSON 长度");
    std::uint8_t tiny[4]{};
    std::uint64_t tinyLen = 0U;
    expectStatus(ofsn_cache_get(ctx.get(), cache, "k1", 2U, tiny, sizeof(tiny), &tinyLen),
                 OFSN_ERR_BUFFER_TOO_SMALL, "过小缓冲返 BUFFER_TOO_SMALL");
    check(tinyLen == probeLen, "过小缓冲返回长度一致");
  }
  const std::string statsBeforeGet = callStatsJson(ctx.get(), cache);
  check(statsBeforeGet.find("\"hits\":\"0\"") != std::string::npos, "两阶段探长零副作用：hits 保持 0");
  check(statsBeforeGet.find("\"misses\":\"0\"") != std::string::npos, "两阶段探长零副作用：misses 保持 0");

  // 正式读取 k1（将其提升为 MRU，使 k2 成为最久未用的 LRU 尾部）。
  const std::string k1Json = callGetJson(ctx.get(), cache, "k1");
  check(k1Json.find("\"found\":true") != std::string::npos && k1Json.find("\"valueBase64\":\"dmFsMQ==\"") != std::string::npos,
        "k1 命中且 Base64 精确匹配");

  // 写入第 4 条 k4，触发 LRU 驱逐最久未用的 k2。
  expectStatus(ofsn_cache_set(ctx.get(), cache, "k4", 2U, v4, sizeof(v4), u8("null"), 4U), OFSN_OK, "写入 k4 触发 LRU 驱逐");
  std::int32_t hasK2 = 1;
  std::int32_t hasK1 = 0;
  expectStatus(ofsn_cache_exists(ctx.get(), cache, "k2", 2U, &hasK2), OFSN_OK, "检查 k2");
  expectStatus(ofsn_cache_exists(ctx.get(), cache, "k1", 2U, &hasK1), OFSN_OK, "检查 k1");
  check(hasK2 == 0 && hasK1 == 1, "LRU 精确驱逐 k2 并保留 k1");

  const std::string statsAfterEvict = callStatsJson(ctx.get(), cache);
  check(statsAfterEvict.find("\"evictions\":\"1\"") != std::string::npos, "统计记录 evictions=1");
  check(statsAfterEvict.find("\"hits\":\"1\"") != std::string::npos, "统计记录 hits=1");

  // 测试 remove 与 clear。
  std::int32_t removed = 0;
  expectStatus(ofsn_cache_remove(ctx.get(), cache, "k3", 2U, &removed), OFSN_OK, "移除 k3");
  check(removed == 1, "k3 成功移除");
  expectStatus(ofsn_cache_clear(ctx.get(), cache), OFSN_OK, "清空缓存");

  // 测试 TTL 过期惰性驱逐。
  expectStatus(ofsn_cache_set(ctx.get(), cache, "ttlKey", 6U, v1, sizeof(v1), u8("\"40\""), 4U), OFSN_OK, "写入 40ms TTL 条目");
  const std::string beforeExp = callGetJson(ctx.get(), cache, "ttlKey");
  check(beforeExp.find("\"found\":true") != std::string::npos, "TTL 未过期前命中");
  std::this_thread::sleep_for(std::chrono::milliseconds(70));
  const std::string afterExp = callGetJson(ctx.get(), cache, "ttlKey");
  check(afterExp.find("\"found\":false") != std::string::npos, "TTL 过期后未命中");
  const std::string statsAfterExp = callStatsJson(ctx.get(), cache);
  check(statsAfterExp.find("\"expiredEvictions\":\"1\"") != std::string::npos, "统计记录 expiredEvictions=1");

  // m-4：remove 遇到已过期条目应清零移除、递增 expiredEvictions 并返回 0 (false)。
  expectStatus(ofsn_cache_set(ctx.get(), cache, "ttlRem", 6U, v1, sizeof(v1), u8("\"35\""), 4U), OFSN_OK, "写入 35ms TTL 条目供 remove");
  std::this_thread::sleep_for(std::chrono::milliseconds(70));
  std::int32_t removedExpired = 1;
  expectStatus(ofsn_cache_remove(ctx.get(), cache, "ttlRem", 6U, &removedExpired), OFSN_OK, "remove 过期条目");
  check(removedExpired == 0, "m-4 remove 已过期条目返回 0 (false)");
  const std::string statsAfterRemExp = callStatsJson(ctx.get(), cache);
  check(statsAfterRemExp.find("\"expiredEvictions\":\"2\"") != std::string::npos, "m-4 统计递增 expiredEvictions=2");

  expectStatus(ofsn_cache_close(ctx.get(), cache), OFSN_OK, "关闭 LRU 缓存");
}

// 用例 3A：公开 C ABI（legacy_literal）强租户隔离、强制三作用域与越权 close 拒止（B-2 / B-3 / B-6）。
void testPublicCAbiTenantIsolationAndCloseAuth() {
  LegacyCtxGuard noPerm("[]");
  LegacyCtxGuard onlyAccess("[\"cache.access\"]");
  LegacyCtxGuard aliceNoRt("[\"cache.access\",\"cache.tenant.alice\"]");
  LegacyCtxGuard aliceNoTenant("[\"cache.access\",\"cache.runtime.rt-a\"]");
  LegacyCtxGuard aliceRtA("[\"cache.access\",\"cache.tenant.alice\",\"cache.runtime.rt-a\"]");
  LegacyCtxGuard aliceRtB("[\"cache.access\",\"cache.tenant.alice\",\"cache.runtime.rt-b\"]");
  LegacyCtxGuard bobRtA("[\"cache.access\",\"cache.tenant.bob\",\"cache.runtime.rt-a\"]");

  const std::string optsAliceA =
      "{\"namespaceId\":\"iso\",\"principalId\":\"alice\",\"runtimeId\":\"rt-a\"}";
  ofsn_cache_t* cAlice = nullptr;
  expectStatus(ofsn_cache_open(noPerm.get(), u8(optsAliceA.data()), optsAliceA.size(), &cAlice),
               OFSN_ERR_PERMISSION_DENIED, "无权限拒止");
  expectStatus(ofsn_cache_open(onlyAccess.get(), u8(optsAliceA.data()), optsAliceA.size(), &cAlice),
               OFSN_ERR_PERMISSION_DENIED, "缺 tenant 与 runtime scope 拒止");
  expectStatus(ofsn_cache_open(aliceNoRt.get(), u8(optsAliceA.data()), optsAliceA.size(), &cAlice),
               OFSN_ERR_PERMISSION_DENIED, "B-2 缺 cache.runtime.<id> 强制 fail-closed 拒止");
  expectStatus(ofsn_cache_open(aliceNoTenant.get(), u8(optsAliceA.data()), optsAliceA.size(), &cAlice),
               OFSN_ERR_PERMISSION_DENIED, "B-2 缺 cache.tenant.<id> 强制 fail-closed 拒止");
  expectStatus(ofsn_cache_open(bobRtA.get(), u8(optsAliceA.data()), optsAliceA.size(), &cAlice),
               OFSN_ERR_PERMISSION_DENIED, "跨主体 open 拒止");
  expectStatus(ofsn_cache_open(aliceRtB.get(), u8(optsAliceA.data()), optsAliceA.size(), &cAlice),
               OFSN_ERR_PERMISSION_DENIED, "跨 runtimeId open 拒止");
  expectStatus(ofsn_cache_open(aliceRtA.get(), u8(optsAliceA.data()), optsAliceA.size(), &cAlice),
               OFSN_OK, "alice/rt-a 合法打开");

  const std::uint8_t secretBytes[] = {'t', 'o', 'p', '-', 's', 'e', 'c', 'r', 'e', 't'};
  expectStatus(ofsn_cache_set(aliceRtA.get(), cAlice, "s", 1U, secretBytes, sizeof(secretBytes), u8("null"), 4U),
               OFSN_OK, "alice/rt-a 写入");
  std::uint64_t outLen = 0U;
  expectStatus(ofsn_cache_get(bobRtA.get(), cAlice, "s", 1U, nullptr, 0U, &outLen),
               OFSN_ERR_PERMISSION_DENIED, "跨 principalId 读取拒止");
  expectStatus(ofsn_cache_get(aliceRtB.get(), cAlice, "s", 1U, nullptr, 0U, &outLen),
               OFSN_ERR_PERMISSION_DENIED, "跨 runtimeId 读取拒止");
  expectStatus(ofsn_cache_set(bobRtA.get(), cAlice, "s", 1U, secretBytes, sizeof(secretBytes), u8("null"), 4U),
               OFSN_ERR_PERMISSION_DENIED, "跨 principalId 写入拒止");
  expectStatus(ofsn_cache_clear(aliceRtB.get(), cAlice),
               OFSN_ERR_PERMISSION_DENIED, "跨 runtimeId 清空拒止");

  // B-3：租户 B 持合法 cache.access 越权 close 必拒 -9，且原句柄完好可读！
  expectStatus(ofsn_cache_close(noPerm.get(), cAlice),
               OFSN_ERR_PERMISSION_DENIED, "B-3 无权 close 拒止");
  expectStatus(ofsn_cache_close(bobRtA.get(), cAlice),
               OFSN_ERR_PERMISSION_DENIED, "B-3 租户 B 越权 close 拒止");
  expectStatus(ofsn_cache_close(aliceRtB.get(), cAlice),
               OFSN_ERR_PERMISSION_DENIED, "B-3 跨 runtimeId 越权 close 拒止");
  const std::string stillReadable = callGetJson(aliceRtA.get(), cAlice, "s");
  check(stillReadable.find("\"found\":true") != std::string::npos, "B-3 越权 close 被拒后原句柄依然完好可读");

  expectStatus(ofsn_cache_close(aliceRtA.get(), cAlice), OFSN_OK, "合法所有者关闭 alice/rt-a");
}

// 用例 3B（Core 内部 managed_r1 预留路径单元测试）：校验 subjectId+非空 applicationId、跨路由接管拒止与撤销即时生效。
void testManagedR1CoreReservedRouteUnit() {
  const std::uint8_t secretBytes[] = {'t', 'o', 'p', '-', 's', 'e', 'c', 'r', 'e', 't'};
  std::uint64_t outLen = 0U;
  const char* const pEpoch = "11111111-1111-1111-1111-111111111111";
  const char* const mEpoch = "22222222-2222-2222-2222-222222222222";
  const char* const compatId = "cache-managed-catalog";

  auto authState = std::make_shared<ofsl::runtime::AuthorityState>();
  authState->managed = std::make_shared<ofsl::runtime::policy::ManagedState>();
  auto& m = *authState->managed;
  m.targetId = "cache-managed-sec";
  m.runtimeDomainId = "cache-fixture-domain";
  m.policyEpoch = pEpoch;
  m.managerEpoch = mEpoch;
  m.compatibilityId = compatId;
  m.trustedTime = true;
  m.limits.policyPublicationsPerSecond = 50U;
  m.limits.policyPublicationBurst = 20U;
  m.limits.ownerRotationsPerMinute = 60U;
  m.limits.ownerRotationBurst = 16U;
  m.definitions.emplace("cache.access", ofsl::runtime::policy::Definition{"filesystem_io", "", false, true});
  m.roots.push_back(ofsl::runtime::policy::FileSelector{"filesystem", "cache-root", "file://cache-root", true});
  auto initSnap = std::make_shared<ofsl::runtime::policy::Snapshot>();
  initSnap->targetId = m.targetId;
  initSnap->policyEpoch = pEpoch;
  initSnap->revision = 1U;
  initSnap->compatibilityId = compatId;
  m.snapshot = initSnap;

  Token auth{};
  std::uint64_t tLen = 0U;
  {
    std::lock_guard<std::mutex> lock(ofsl::runtime::authorityRegistry().mutex);
    auto& reg = ofsl::runtime::authorityRegistry();
    authState->instance = reg.nextIdentity++;
    expectStatus(ofsl::runtime::freshToken(&authState->token), OFSN_OK, "分配 authority token");
    reg.tokens.emplace(authState->token, ofsl::runtime::ActiveToken{
        ofsl::runtime::TokenKind::Authority, authState, {}, {}, {}});
    ofsl::runtime::publishToken(authState->token, auth.data(), &tLen);
  }
  struct AuthCloser final {
    Token& tok;
    ~AuthCloser() { static_cast<void>(ofsn_host_authority_shutdown_v1(tok.data(), tok.size())); }
  } authCloser{auth};

  std::array<std::uint8_t, 4096> qOut{};
  const std::uint64_t now = wallNowMs();

  auto makePrincipal = [&](const bool withWindow, const std::string& sub, const std::string& appId) {
    return std::string("{\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"") + appId
        + "\",\"subjectId\":\"" + sub + "\",\"tenantId\":null,"
        + (withWindow
               ? "\"sessionId\":\"sess-1\",\"authenticatedAtMs\":\"" + std::to_string(now - 100U)
                     + "\",\"validUntilMs\":\"" + std::to_string(now + 3500000U) + "\"}"
               : "\"session\":{\"mode\":\"exact\",\"sessionId\":\"sess-1\"}}");
  };
  auto makeBinding = [&](const std::string& id, const std::string& sub, const std::string& appId) {
    return std::string("{\"id\":\"") + id + "\",\"revision\":\"1\",\"principal\":" + makePrincipal(false, sub, appId)
        + ",\"groupId\":\"33333333-3333-3333-3333-333333333331\",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"cache-root\",\"uri\":\"file://cache-root\",\"scopeKind\":\"subtree\"},\"effect\":\"allow\",\"validUntilMs\":\""
        + std::to_string(now + 3500000U) + "\"}";
  };

  const std::string snap =
      std::string("{\"schemaVersion\":\"1\",\"targetId\":\"cache-managed-sec\",\"policyEpoch\":\"") + pEpoch
      + "\",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\"" + compatId
      + "\"},\"groups\":[{\"id\":\"33333333-3333-3333-3333-333333333331\",\"revision\":\"1\",\"displayName\":\"cache组\",\"description\":\"\",\"actions\":[\"cache.access\"]}],\"bindings\":["
      + makeBinding("44444444-4444-4444-4444-444444444441", "sub-alice", "app-alpha") + ","
      + makeBinding("44444444-4444-4444-4444-444444444442", "sub-bob", "app-alpha") + ","
      + makeBinding("44444444-4444-4444-4444-444444444443", "sub-alice", "app-beta")
      + "],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
  const std::string pub =
      std::string("{\"schemaVersion\":\"1\",\"targetId\":\"cache-managed-sec\",\"policyEpoch\":\"") + pEpoch
      + "\",\"managerEpoch\":\"" + mEpoch
      + "\",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":\"" + mEpoch
      + ":1\",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snap + "}";
  expectStatus(ofsn_policy_publish_v1(auth.data(), auth.size(), u8(pub.data()), pub.size(), qOut.data(), qOut.size(), &tLen),
               OFSN_OK, "发布 cache managed_r1 策略");

  auto bindManaged = [&](const std::string& sub, const std::string& appId, Token* outOwner, Token* outGrant, std::uint64_t* outGen) -> ofsn_context_t* {
    const std::string oIn = std::string("{\"schemaVersion\":\"1\",\"principal\":") + makePrincipal(true, sub, appId)
        + ",\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"4\"}";
    expectStatus(ofsn_resource_owner_create_managed_v1(auth.data(), auth.size(), u8(oIn.data()), oIn.size(),
                                                       outOwner->data(), outOwner->size(), &tLen),
                 OFSN_OK, "创建 managed owner");
    const char* const scopes = "[\"cache.access\"]";
    expectStatus(ofsn_grant_issue_v1(auth.data(), auth.size(), outOwner->data(), outOwner->size(),
                                     "file://cache-root", 17U, OFSN_GRANT_SCOPE_SUBTREE,
                                     u8(scopes), std::strlen(scopes), now + 300000U,
                                     outGrant->data(), outGrant->size(), &tLen, outGen),
                 OFSN_OK, "签发 cache managed grant");
    ofsn_context_t* rawCtx = nullptr;
    expectStatus(ofsn_verified_context_bind_v1(auth.data(), auth.size(), outOwner->data(), outOwner->size(),
                                               outGrant->data(), outGrant->size(), *outGen, &rawCtx),
                 OFSN_OK, "绑定 managed verified context");
    return rawCtx;
  };

  Token ownAliceA{}, grAliceA{}, ownBobA{}, grBobA{}, ownAliceB{}, grAliceB{};
  std::uint64_t genAliceA = 0U, genBobA = 0U, genAliceB = 0U;
  ofsn_context_t* mAliceA = bindManaged("sub-alice", "app-alpha", &ownAliceA, &grAliceA, &genAliceA);
  ofsn_context_t* mBobA = bindManaged("sub-bob", "app-alpha", &ownBobA, &grBobA, &genBobA);
  ofsn_context_t* mAliceB = bindManaged("sub-alice", "app-beta", &ownAliceB, &grAliceB, &genAliceB);

  const std::string managedOpts =
      "{\"namespaceId\":\"m-ns\",\"principalId\":\"sub-alice\",\"runtimeId\":\"app-alpha\"}";
  ofsn_cache_t* mCache = nullptr;
  expectStatus(ofsl::cache::open(mBobA, u8(managedOpts.data()), managedOpts.size(), &mCache),
               OFSN_ERR_PERMISSION_DENIED, "managed_r1 跨主体 open 拒止");
  expectStatus(ofsl::cache::open(mAliceB, u8(managedOpts.data()), managedOpts.size(), &mCache),
               OFSN_ERR_PERMISSION_DENIED, "managed_r1 跨 runtimeId(applicationId) open 拒止");
  expectStatus(ofsl::cache::open(mAliceA, u8(managedOpts.data()), managedOpts.size(), &mCache),
               OFSN_OK, "managed_r1 合法主体+runtime open 成功");
  expectStatus(ofsl::cache::set(mAliceA, mCache, "mk", 2U, secretBytes, 4U, u8("null"), 4U),
               OFSN_OK, "managed_r1 合法写入");
  expectStatus(ofsl::cache::get(mBobA, mCache, "mk", 2U, nullptr, 0U, &outLen),
               OFSN_ERR_PERMISSION_DENIED, "managed_r1 跨主体读取拒止");
  expectStatus(ofsl::cache::get(mAliceB, mCache, "mk", 2U, nullptr, 0U, &outLen),
               OFSN_ERR_PERMISSION_DENIED, "managed_r1 跨 runtimeId 读取拒止");
  expectStatus(ofsl::cache::close(mBobA, mCache),
               OFSN_ERR_PERMISSION_DENIED, "managed_r1 跨主体越权 close 拒止");

  // B-2 跨路由接管拒止：即使 legacy_literal 持有同名 tenant/runtime 作用域，也严禁接管 managed_r1 实例（反之亦然）。
  LegacyCtxGuard legacySameNames("[\"cache.access\",\"cache.tenant.sub-alice\",\"cache.runtime.app-alpha\"]");
  expectStatus(ofsl::cache::get(legacySameNames.get(), mCache, "mk", 2U, nullptr, 0U, &outLen),
               OFSN_ERR_PERMISSION_DENIED, "B-2 legacy_literal 跨路由读取 managed_r1 实例拒止");
  expectStatus(ofsl::cache::close(legacySameNames.get(), mCache),
               OFSN_ERR_PERMISSION_DENIED, "B-2 legacy_literal 跨路由关闭 managed_r1 实例拒止");

  ofsn_cache_t* lCache = nullptr;
  expectStatus(ofsn_cache_open(legacySameNames.get(), u8(managedOpts.data()), managedOpts.size(), &lCache),
               OFSN_OK, "legacy_literal 同名打开独立实例");
  expectStatus(ofsl::cache::get(mAliceA, lCache, "mk", 2U, nullptr, 0U, &outLen),
               OFSN_ERR_PERMISSION_DENIED, "B-2 managed_r1 跨路由读取 legacy_literal 实例拒止");
  expectStatus(ofsn_cache_close(legacySameNames.get(), lCache), OFSN_OK, "关闭 legacy_literal 独立实例");

  // 撤销 grant 后再次访问立即返 PERMISSION_DENIED，且撤销后 close 亦需先合法恢复或走 ownerCleanup。
  std::uint64_t revGen = 0U;
  expectStatus(ofsn_grant_revoke_v1(auth.data(), auth.size(), grAliceA.data(), grAliceA.size(), genAliceA, &revGen),
               OFSN_OK, "撤销 managed grant");
  expectStatus(ofsl::cache::get(mAliceA, mCache, "mk", 2U, nullptr, 0U, &outLen),
               OFSN_ERR_PERMISSION_DENIED, "撤销 grant 后访问立即拒止");
  expectStatus(ofsl::cache::close(mAliceA, mCache),
               OFSN_ERR_PERMISSION_DENIED, "撤销 grant 后 close 亦拒止");

  // 交由 ownerCleanup 清理该测试遗留句柄。
  expectStatus(ofsn_cache_owner_cleanup(), OFSN_OK, "Core managed_r1 单测结束回收");
  static_cast<void>(ofsn_verified_context_destroy_v1(ownAliceA.data(), ownAliceA.size(), &mAliceA));
  static_cast<void>(ofsn_verified_context_destroy_v1(ownBobA.data(), ownBobA.size(), &mBobA));
  static_cast<void>(ofsn_verified_context_destroy_v1(ownAliceB.data(), ownAliceB.size(), &mAliceB));
}

// 用例 4：8 线程 x 200 轮 = 1,600 次并发读写/驱逐/开关压测 + ownerCleanup 幂等回收。
void testConcurrencyStressAndOwnerCleanup() {
  LegacyCtxGuard sharedCtx("[\"cache.access\",\"cache.tenant.stress\",\"cache.runtime.rt-stress\"]");
  const std::string sharedOpts =
      "{\"namespaceId\":\"stress\",\"principalId\":\"stress\",\"runtimeId\":\"rt-stress\",\"maxEntries\":64,\"maxBytes\":\"8192\"}";
  ofsn_cache_t* sharedCache = nullptr;
  expectStatus(ofsn_cache_open(sharedCtx.get(), u8(sharedOpts.data()), sharedOpts.size(), &sharedCache),
               OFSN_OK, "打开并发压测共享缓存");

  std::atomic<int> failures{0};
  std::atomic<int> totalRounds{0};
  constexpr int kThreads = 8;
  constexpr int kRoundsPerThread = 200;

  std::vector<std::thread> workers;
  workers.reserve(kThreads);
  for (int t = 0; t < kThreads; ++t) {
    workers.emplace_back([&, t]() {
      for (int r = 0; r < kRoundsPerThread; ++r) {
        const std::string key = "k-" + std::to_string((t * 17 + r) % 96);
        const std::string payload = "val-" + std::to_string(t) + "-" + std::to_string(r);
        const ofsn_status_t stSet = ofsn_cache_set(
            sharedCtx.get(), sharedCache,
            key.data(), key.size(),
            u8(payload.data()), payload.size(),
            (r % 7 == 0) ? u8("\"500\"") : u8("null"),
            (r % 7 == 0) ? 5U : 4U);
        if (stSet != OFSN_OK) { failures.fetch_add(1); return; }

        std::uint64_t outLen = 0U;
        std::array<std::uint8_t, 512> outBuf{};
        const ofsn_status_t stGet = ofsn_cache_get(
            sharedCtx.get(), sharedCache,
            key.data(), key.size(),
            outBuf.data(), outBuf.size(), &outLen);
        if (stGet != OFSN_OK && stGet != OFSN_ERR_BUFFER_TOO_SMALL) { failures.fetch_add(1); return; }

        std::int32_t existsVal = 0;
        if (ofsn_cache_exists(sharedCtx.get(), sharedCache, key.data(), key.size(), &existsVal) != OFSN_OK) {
          failures.fetch_add(1);
          return;
        }
        if (r % 5 == 0) {
          std::int32_t remVal = 0;
          if (ofsn_cache_remove(sharedCtx.get(), sharedCache, key.data(), key.size(), &remVal) != OFSN_OK) {
            failures.fetch_add(1);
            return;
          }
        }
        if (r % 25 == 0) {
          ofsn_cache_t* ephemeral = nullptr;
          if (ofsn_cache_open(sharedCtx.get(), u8(sharedOpts.data()), sharedOpts.size(), &ephemeral) != OFSN_OK) {
            failures.fetch_add(1);
            return;
          }
          if (ofsn_cache_set(sharedCtx.get(), ephemeral, "e", 1U, u8("1234"), 4U, u8("null"), 4U) != OFSN_OK
              || ofsn_cache_close(sharedCtx.get(), ephemeral) != OFSN_OK) {
            failures.fetch_add(1);
            return;
          }
        }
        totalRounds.fetch_add(1, std::memory_order_relaxed);
      }
    });
  }
  for (auto& w : workers) w.join();

  check(failures.load() == 0, "8 线程 x 200 轮并发压测零错误");
  check(totalRounds.load() == kThreads * kRoundsPerThread, "总计完成 1600 轮并发压测");

  // B-1 + m-5：显式保留 sharedCache 并额外打开 70 个未关闭活跃句柄（跨越 64 槽分批界限），
  // 在 Linux ASan+UBSan+LSan 下验证 ownerCleanup 分批先解锁后 reset 0 UAF / 0 泄漏。
  std::vector<ofsn_cache_t*> unclosedHandles;
  unclosedHandles.reserve(70U);
  for (int i = 0; i < 70; ++i) {
    ofsn_cache_t* h = nullptr;
    expectStatus(ofsn_cache_open(sharedCtx.get(), u8(sharedOpts.data()), sharedOpts.size(), &h),
                 OFSN_OK, "打开未关闭活跃句柄供分批 ownerCleanup");
    const std::string val = "secret-" + std::to_string(i);
    expectStatus(ofsn_cache_set(sharedCtx.get(), h, "leak", 4U, u8(val.data()), val.size(), u8("null"), 4U),
                 OFSN_OK, "向未关闭句柄写入敏感数据");
    unclosedHandles.push_back(h);
  }

  expectStatus(ofsn_cache_owner_cleanup(), OFSN_OK, "ownerCleanup 分批全量清零回收（71 个活跃句柄）");
  expectStatus(ofsn_cache_owner_cleanup(), OFSN_OK, "ownerCleanup 二次调用幂等返回 OK");
  std::int32_t existsAfterCleanup = 1;
  expectStatus(ofsn_cache_exists(sharedCtx.get(), sharedCache, "k-0", 3U, &existsAfterCleanup),
               OFSN_ERR_NOT_INITIALIZED, "ownerCleanup 后原 sharedCache 句柄已彻底失效");
  for (ofsn_cache_t* const leaked : unclosedHandles) {
    expectStatus(ofsn_cache_exists(sharedCtx.get(), leaked, "leak", 4U, &existsAfterCleanup),
                 OFSN_ERR_NOT_INITIALIZED, "ownerCleanup 后全部 70 个活跃句柄均已彻底失效");
  }
}

}  // namespace

int main() {
  try {
    testHardLimitsAndStrictJson();
    testKeyLenMemoryAccounting();
    testLruSecureZeroTtlAndZeroSideEffectProbe();
    testPublicCAbiTenantIsolationAndCloseAuth();
    testManagedR1CoreReservedRouteUnit();
    testConcurrencyStressAndOwnerCleanup();
    std::printf("CACHE_TENANT_CONCURRENCY_SUITE_OK\n");
    return 0;
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "CACHE_SUITE_FAIL: %s\n", ex.what());
    return 1;
  }
}
