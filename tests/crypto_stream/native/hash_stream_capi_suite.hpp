// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OFSL_HASH_STREAM_CAPI_SUITE_HPP
#define OFSL_HASH_STREAM_CAPI_SUITE_HPP

#include "ofsn_context.h"
#include "ofsn_crypto_stream.h"
#include <array>
#include <cstdint>
#include <cstdio>
#include <string>

namespace hash_stream_capi_tests {

inline int runHashStreamCapiSuite() {
  int failures = 0;
  auto expect = [&](bool condition, const char* message) {
    if (!condition) { std::printf("失败：HashStream C ABI %s\n", message); ++failures; }
  };
  constexpr char kPerms[] = "[\"crypto_stream.stream\"]";
  ofsn_context_t* ctx = nullptr;
  expect(ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(kPerms), sizeof(kPerms) - 1, &ctx) == OFSN_OK
         && ctx != nullptr, "创建流式权限上下文");
  if (ctx == nullptr) return failures;

  const char alg[] = "SHA-256";
  ofsn_hash_stream_t* state = nullptr;
  expect(ofsn_hash_stream_create(ctx, alg, 7, 0, &state) == OFSN_OK && state != nullptr, "创建 HashStream");
  if (state == nullptr) {
    static_cast<void>(ofsn_context_destroy(ctx));
    return failures;
  }
  constexpr std::uint8_t a[] = {'a'};
  constexpr std::uint8_t bc[] = {'b', 'c'};
  expect(ofsn_hash_stream_update(ctx, state, a, 1) == OFSN_OK, "写入第一块");
  std::uint64_t required = 0;
  expect(ofsn_hash_stream_complete(ctx, state, nullptr, 0, &required) == OFSN_OK && required == 32,
         "probe 保留状态");
  std::array<std::uint8_t, 32> output{};
  output.fill(0xaa);
  expect(ofsn_hash_stream_complete(ctx, state, output.data(), 31, &required) == OFSN_ERR_BUFFER_TOO_SMALL
         && output.front() == 0xaa && output.back() == 0xaa, "短缓冲区零提交");
  expect(ofsn_hash_stream_update(ctx, state, nullptr, 0) == OFSN_OK, "空块不影响摘要");
  expect(ofsn_hash_stream_update(ctx, state, nullptr, 1) == OFSN_ERR_NULL_PTR, "空传输指针拒绝");
  expect(ofsn_hash_stream_update(ctx, state, bc, 2) == OFSN_OK, "重试后写入第二块");
  expect(ofsn_hash_stream_complete(ctx, state, output.data(), output.size(), &required) == OFSN_OK,
         "真正 copy 提交终态");
  static constexpr std::array<std::uint8_t, 32> kAbcSha256 = {
      0xba, 0x78, 0x16, 0xbf, 0x8f, 0x01, 0xcf, 0xea, 0x41, 0x41, 0x40, 0xde, 0x5d, 0xae, 0x22, 0x23,
      0xb0, 0x03, 0x61, 0xa3, 0x96, 0x17, 0x7a, 0x9c, 0xb4, 0x10, 0xff, 0x61, 0xf2, 0x00, 0x15, 0xad};
  expect(output == kAbcSha256, "分块结果为 abc 标准摘要");
  expect(ofsn_hash_stream_update(ctx, state, a, 1) == OFSN_CRYPTO_STREAM_ERR_INVALID_STATE, "终态拒绝 update");
  expect(ofsn_hash_stream_complete(ctx, state, output.data(), output.size(), &required) == OFSN_CRYPTO_STREAM_ERR_INVALID_STATE,
         "终态拒绝 digest");
  expect(ofsn_hash_stream_destroy(state) == OFSN_OK, "显式销毁终态流句柄");
  expect(ofsn_hash_stream_destroy(state) == OFSN_ERR_NOT_INITIALIZED, "重复销毁安全拒绝");

  std::array<ofsn_hash_stream_t*, 1024> active{};
  for (auto& handle : active) expect(ofsn_hash_stream_create(ctx, alg, 7, 0, &handle) == OFSN_OK, "1024 个活动状态准入");
  auto* unchanged = state;
  expect(ofsn_hash_stream_create(ctx, alg, 7, 0, &unchanged) == OFSN_ERR_RESOURCE_EXHAUSTED && unchanged == state,
         "第1025个创建不写 out");
  const auto stale = active[0];
  expect(ofsn_hash_stream_destroy(stale) == OFSN_OK, "显式销毁释放 quota");
  expect(ofsn_hash_stream_create(ctx, alg, 7, 0, &active[0]) == OFSN_OK && active[0] != stale, "slot复用具有新 identity");
  expect(ofsn_hash_stream_update(ctx, stale, a, 1) == OFSN_ERR_NOT_INITIALIZED, "旧 identity 拒绝");
  for (const auto handle : active) expect(ofsn_hash_stream_destroy(handle) == OFSN_OK, "清理活动状态");
  expect(ofsn_hash_stream_destroy(nullptr) == OFSN_ERR_NOT_INITIALIZED, "空 identity 拒绝");
  for (auto& handle : active) expect(ofsn_hash_stream_create(ctx, alg, 7, 0, &handle) == OFSN_OK, "cleanup 前填满1024配额");
  expect(ofsn_crypto_stream_owner_cleanup() == OFSN_OK, "正式生成 owner cleanup 回收全部资源");
  expect(ofsn_crypto_stream_owner_cleanup() == OFSN_OK, "owner cleanup 幂等");
  for (const auto handle : active) expect(ofsn_hash_stream_update(ctx, handle, nullptr, 0) == OFSN_ERR_NOT_INITIALIZED,
                                         "cleanup 后旧 C ABI identity 不复活");
  for (auto& handle : active) expect(ofsn_hash_stream_create(ctx, alg, 7, 0, &handle) == OFSN_OK, "cleanup 归还全部1024配额");
  expect(ofsn_crypto_stream_owner_cleanup() == OFSN_OK, "清理重新准入的全部 C ABI 状态");
  static_cast<void>(ofsn_context_destroy(ctx));
  std::printf("HASH_STREAM_CABI=%s\n", failures == 0 ? "passed" : "failed");
  return failures;
}

}  // namespace hash_stream_capi_tests
#endif
