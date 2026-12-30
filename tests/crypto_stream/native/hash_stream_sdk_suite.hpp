// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OFSL_HASH_STREAM_SDK_SUITE_HPP
#define OFSL_HASH_STREAM_SDK_SUITE_HPP

#include "CryptoStream.hpp"
#include "ofsn_context.h"
#include "ofsn_crypto_stream.h"
#include <array>
#include <cstdint>
#include <cstdio>
#include <span>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace hash_stream_sdk_tests {
using Stream = openfsn::crypto::stream::HashStream;
template <typename T> concept HasPublicDestroy = requires(T& value) { value.destroy(); };
template <typename T> concept HasPublicDispose = requires(T& value) { value.dispose(); };
template <typename T> concept HasPublicOwnerCleanup = requires { T::ownerCleanup(); };
static_assert(!HasPublicDestroy<Stream> && HasPublicDispose<Stream> && !HasPublicOwnerCleanup<Stream>);

inline std::string toHex(const std::vector<std::uint8_t>& bytes) {
  static constexpr char kHex[] = "0123456789abcdef";
  std::string out;
  out.reserve(bytes.size() * 2);
  for (const auto b : bytes) {
    out.push_back(kHex[(b >> 4) & 0x0f]);
    out.push_back(kHex[b & 0x0f]);
  }
  return out;
}

inline int runHashStreamSdkSuite() {
  int failures = 0;
  auto expect = [&](bool condition, const char* message) {
    if (!condition) { std::printf("失败：HashStream SDK %s\n", message); ++failures; }
  };
  constexpr char kPerms[] = "[\"crypto_stream.stream\"]";
  ofsn_context_t* rawCtx = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(kPerms), sizeof(kPerms) - 1, &rawCtx) != OFSN_OK
      || rawCtx == nullptr) {
    std::printf("失败：HashStream SDK 创建上下文\n");
    return 1;
  }
  try {
    const openfsn::crypto_stream::OfslContext ctx(rawCtx);
    {
      auto stream = Stream::create(ctx, "SHA-256", 0);
      constexpr std::uint8_t a[] = {'a'};
      constexpr std::uint8_t bc[] = {'b', 'c'};
      stream.update(ctx, std::span<const std::uint8_t>(a));
      stream.update(ctx, std::span<const std::uint8_t>(bc));
      expect(toHex(stream.digest(ctx)) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
             "公开资源分块摘要匹配标准向量");
    }
    for (int i = 0; i < 160; ++i) {
      try {
        auto abandoned = Stream::create(ctx, "SHA-256", 0);
        throw std::runtime_error("测试 Native RAII 异常清理");
      } catch (const std::runtime_error&) {}
    }
    {
      auto destination = Stream::create(ctx, "SHA-256", 0);
      auto source = Stream::create(ctx, "SHA-256", 0);
      destination = std::move(source);
      try {
        (void)source.digest(ctx);
        expect(false, "move assignment 来源拒绝摘要");
      } catch (const openfsn::crypto_stream::OFSLError& error) {
        expect(error.code == OFSN_ERR_NOT_INITIALIZED, "move assignment 来源返回未初始化");
      }
      for (int i = 0; i < 160; ++i) destination = Stream::create(ctx, "SHA-256", 0);
      destination = std::move(source);
      try {
        (void)destination.digest(ctx);
        expect(false, "赋入已移出来源后目标拒绝摘要");
      } catch (const openfsn::crypto_stream::OFSLError& error) {
        expect(error.code == OFSN_ERR_NOT_INITIALIZED, "空来源赋值目标返回未初始化");
      }
      destination = Stream::create(ctx, "SHA-256", 0);
      auto* self = &destination;
      destination = std::move(*self);
      constexpr auto emptyDigest = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
      expect(toHex(destination.digest(ctx)) == emptyDigest, "self move assignment 保留资源");
      try {
        (void)destination.digest(ctx);
        expect(false, "终态资源拒绝重复摘要");
      } catch (const openfsn::crypto_stream::OFSLError& error) {
        expect(error.code == OFSN_CRYPTO_STREAM_ERR_INVALID_STATE, "终态资源返回 INVALID_STATE");
      }
      destination.dispose();
      destination = Stream::create(ctx, "SHA-256", 0);
      auto moved = std::move(destination);
      expect(toHex(moved.digest(ctx)) == emptyDigest, "move constructor 转移既有资源");
      try {
        (void)destination.digest(ctx);
        expect(false, "move constructor 来源拒绝摘要");
      } catch (const openfsn::crypto_stream::OFSLError& error) {
        expect(error.code == OFSN_ERR_NOT_INITIALIZED, "move constructor 来源返回未初始化");
      }
    }
    const char alg[] = "SHA-256";
    std::array<ofsn_hash_stream_t*, 1024> active{};
    for (auto& state : active) expect(ofsn_hash_stream_create(rawCtx, alg, 7, 0, &state) == OFSN_OK,
                                     "SDK 异常析构和 move assignment 归还全部 quota");
    ofsn_hash_stream_t* overflow = nullptr;
    expect(ofsn_hash_stream_create(rawCtx, alg, 7, 0, &overflow) == OFSN_ERR_RESOURCE_EXHAUSTED,
           "SDK 清理后准入1024且第1025个拒绝");
    if (overflow != nullptr) (void)ofsn_hash_stream_destroy(overflow);
    for (const auto state : active) {
      if (state != nullptr) expect(ofsn_hash_stream_destroy(state) == OFSN_OK, "清理 quota 断言的状态");
    }
    {
      auto abandoned = Stream::create(ctx, "SHA-256", 0);
      expect(ofsn_crypto_stream_owner_cleanup() == OFSN_OK, "Runtime owner cleanup 回收 SDK abandoned 资源");
      try {
        (void)abandoned.digest(ctx);
        expect(false, "owner cleanup 后旧 SDK 不得复活");
      } catch (const openfsn::crypto_stream::OFSLError& error) {
        expect(error.code == OFSN_ERR_NOT_INITIALIZED, "owner cleanup 后旧 SDK 返回未初始化");
      }
    }
  } catch (const std::exception& error) {
    std::printf("失败：HashStream SDK 异常 %s\n", error.what());
    ++failures;
  }
  static_cast<void>(ofsn_context_destroy(rawCtx));
  std::printf("HASH_STREAM_SDK=%s\n", failures == 0 ? "passed" : "failed");
  return failures;
}
}  // namespace hash_stream_sdk_tests
#endif
