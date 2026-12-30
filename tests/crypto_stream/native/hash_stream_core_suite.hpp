// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// HashStream Core 与有界生命周期聚焦测试；Native/WASM 共用同一 crypto_stream Core。
#ifndef OFSL_HASH_STREAM_CORE_SUITE_HPP
#define OFSL_HASH_STREAM_CORE_SUITE_HPP

#include "crypto_stream_core.h"

#include <array>
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

namespace hash_stream_tests {

namespace {
int failures = 0;
void expect(bool condition, const char* message) {
  if (!condition) { std::printf("失败：%s\n", message); ++failures; }
}

std::string toHex(const std::array<std::uint8_t, 32>& bytes) {
  static constexpr char kDigits[] = "0123456789abcdef";
  std::string out;
  out.reserve(bytes.size() * 2U);
  for (const auto b : bytes) {
    out.push_back(kDigits[(b >> 4U) & 0x0fU]);
    out.push_back(kDigits[b & 0x0fU]);
  }
  return out;
}

void digest(ofsn_hash_stream_t* handle, const char* expectedHex) {
  std::array<std::uint8_t, 32> output{};
  std::uint64_t required = 0;
  expect(ofsl::crypto_stream::hashStreamDigest(nullptr, handle, nullptr, 0, &required) == OFSN_OK && required == 32,
         "摘要 probe 只返回长度");
  expect(ofsl::crypto_stream::hashStreamDigest(nullptr, handle, output.data(), 31, &required) == OFSN_ERR_BUFFER_TOO_SMALL,
         "短缓冲区保持活动状态");
  expect(ofsl::crypto_stream::hashStreamDigest(nullptr, handle, output.data(), output.size(), &required) == OFSN_OK,
         "真实 copy 成功后提交终态");
  expect(toHex(output) == expectedHex, "分块摘要匹配标准向量");
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, nullptr, 0) == OFSN_CRYPTO_STREAM_ERR_INVALID_STATE,
         "digest 后禁止 update");
  expect(ofsl::crypto_stream::hashStreamDigest(nullptr, handle, output.data(), output.size(), &required)
         == OFSN_CRYPTO_STREAM_ERR_INVALID_STATE, "digest 后禁止再次 digest");
  expect(ofsl::crypto_stream::hashStreamDestroy(handle) == OFSN_OK, "destroy 释放终态句柄");
  expect(ofsl::crypto_stream::hashStreamDestroy(handle) == OFSN_ERR_NOT_INITIALIZED, "重复 destroy 不重复释放");
}

void vectorCases() {
  const char alg[] = "SHA-256";
  ofsn_hash_stream_t* handle = nullptr;
  expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &handle) == OFSN_OK, "创建空输入上下文");
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, nullptr, 0) == OFSN_OK, "零长度 update 是无副作用操作");
  digest(handle, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

  expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &handle) == OFSN_OK, "创建 abc 上下文");
  const std::uint8_t a[] = {'a'};
  const std::uint8_t bc[] = {'b', 'c'};
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, nullptr, 1) == OFSN_ERR_NULL_PTR, "传输参数错误不触及算法");
  expect(ofsl::crypto_stream::hashStreamDigest(nullptr, handle, nullptr, 0, nullptr) == OFSN_ERR_NULL_PTR, "缺长度指针不触及算法");
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, a, 1) == OFSN_OK, "update 第一块");
  std::uint64_t required = 0;
  expect(ofsl::crypto_stream::hashStreamDigest(nullptr, handle, nullptr, 0, &required) == OFSN_OK, "中途 probe 不消耗算法状态");
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, bc, 2) == OFSN_OK, "probe 后继续 update");
  digest(handle, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

  expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &handle) == OFSN_OK, "创建多块上下文");
  const std::vector<std::uint8_t> chunk(1000, 'a');
  for (int i = 0; i < 1000; ++i) {
    expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, chunk.data(), chunk.size()) == OFSN_OK, "逐块输入百万字节");
  }
  digest(handle, "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");

  expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &handle) == OFSN_OK, "创建二进制上下文");
  std::array<std::uint8_t, 256> binary{};
  for (std::size_t i = 0; i < binary.size(); ++i) binary[i] = static_cast<std::uint8_t>(i);
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, binary.data(), 17) == OFSN_OK, "二进制第一块");
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, binary.data() + 17, binary.size() - 17) == OFSN_OK, "二进制第二块");
  digest(handle, "40aff2e9d2d8922e47afd4648e6967497158785fbd1da870e7110266bf944880");
}

void lifecycleCases() {
  const char alg[] = "SHA-256";
  std::array<ofsn_hash_stream_t*, 1024> handles{};
  for (auto& handle : handles) {
    expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &handle) == OFSN_OK, "1024 个活动 context 准入");
  }
  ofsn_hash_stream_t* untouched = nullptr;
  expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &untouched) == OFSN_ERR_RESOURCE_EXHAUSTED
         && untouched == nullptr, "第1025个创建在副作用前拒绝且不写 out");
  const auto stale = handles[0];
  expect(ofsl::crypto_stream::hashStreamDestroy(stale) == OFSN_OK, "destroy 回收 quota");
  expect(ofsl::crypto_stream::hashStreamDestroy(stale) == OFSN_ERR_NOT_INITIALIZED, "重复 destroy 安全拒绝");
  expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &handles[0]) == OFSN_OK && handles[0] != stale,
         "slot 复用不复用 identity");
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, stale, nullptr, 0) == OFSN_ERR_NOT_INITIALIZED,
         "旧 identity 不访问新 payload");
  for (const auto handle : handles) expect(ofsl::crypto_stream::hashStreamDestroy(handle) == OFSN_OK, "全部活动 payload 回收");

  expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, nullptr) == OFSN_ERR_NULL_PTR, "空 out 拒绝");
  expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, nullptr, nullptr, 0) == OFSN_ERR_NOT_INITIALIZED, "空 identity 拒绝");

  for (auto& handle : handles) {
    expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &handle) == OFSN_OK, "owner cleanup 前填满配额");
  }
  expect(ofsl::crypto_stream::ownerCleanup() == OFSN_OK, "owner cleanup 回收全部 abandoned payload");
  expect(ofsl::crypto_stream::ownerCleanup() == OFSN_OK, "owner cleanup 重复幂等");
  for (const auto handle : handles) {
    expect(ofsl::crypto_stream::hashStreamUpdate(nullptr, handle, nullptr, 0) == OFSN_ERR_NOT_INITIALIZED,
           "owner cleanup 后旧 identity 失效");
  }
  for (auto& handle : handles) {
    expect(ofsl::crypto_stream::hashStreamCreate(nullptr, alg, 7, 0, &handle) == OFSN_OK, "owner cleanup 归还全部1024配额");
  }
  expect(ofsl::crypto_stream::ownerCleanup() == OFSN_OK, "清理重新准入的全部状态");
}
}  // namespace

inline int runHashStreamCoreSuite() {
  failures = 0;
  vectorCases();
  lifecycleCases();
  std::printf("HASH_STREAM_CORE=%s\n", failures == 0 ? "passed" : "failed");
  return failures;
}

}  // namespace hash_stream_tests
#endif
