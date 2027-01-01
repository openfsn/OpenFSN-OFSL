// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OFSL_HASH_STREAM_SDK_SUITE_HPP
#define OFSL_HASH_STREAM_SDK_SUITE_HPP

#include "CryptoStream.hpp"
#include "ofsn_context.h"
#include "ofsn_crypto_stream.h"
#include <array>
#include <cstdint>
#include <cstdio>
#include <stdexcept>
#include <string>
#include <utility>

namespace hash_stream_sdk_tests {
using Stream = openfsn::crypto::stream::HashStream;
template <typename T> concept HasPublicDestroy = requires(T& value) { value.destroy(); };
template <typename T> concept HasPublicDispose = requires(T& value) { value.dispose(); };
template <typename T> concept HasPublicOwnerCleanup = requires { T::ownerCleanup(); };
static_assert(!HasPublicDestroy<Stream> && HasPublicDispose<Stream> && !HasPublicOwnerCleanup<Stream>);

inline std::string toHex(openfsn::ByteSpan bytes) {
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
    const openfsn::OfslContext ctx(rawCtx);
    {
      auto created = Stream::create(ctx, "SHA-256", 0);
      expect(created.ok(), "创建公开资源 HashStream");
      if (created.ok()) {
        auto stream = std::move(created.value());
        constexpr std::uint8_t a[] = {'a'};
        constexpr std::uint8_t bc[] = {'b', 'c'};
        expect(stream.update(ctx, openfsn::ByteSpan(a)).ok(), "分块 update a 成功");
        expect(stream.update(ctx, openfsn::ByteSpan(bc)).ok(), "分块 update bc 成功");
        const auto d = stream.digest(ctx);
        expect(d.ok() && toHex(d.value()) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
               "公开资源分块摘要匹配标准向量");
      }
    }
    for (int i = 0; i < 160; ++i) {
      try {
        auto created = Stream::create(ctx, "SHA-256", 0);
        expect(created.ok(), "RAII 异常清理创建流成功");
        auto abandoned = std::move(created.value());
        throw std::runtime_error("测试 Native RAII 异常清理");
      } catch (const std::runtime_error&) {}
    }
    {
      auto destCreated = Stream::create(ctx, "SHA-256", 0);
      auto srcCreated = Stream::create(ctx, "SHA-256", 0);
      expect(destCreated.ok() && srcCreated.ok(), "move 测试创建流成功");
      if (destCreated.ok() && srcCreated.ok()) {
        auto destination = std::move(destCreated.value());
        auto source = std::move(srcCreated.value());
        destination = std::move(source);
        const auto srcAfterMove = source.digest(ctx);
        expect(!srcAfterMove.ok() && srcAfterMove.code() == OFSN_ERR_NOT_INITIALIZED,
               "move assignment 来源返回未初始化");
        for (int i = 0; i < 160; ++i) {
          auto next = Stream::create(ctx, "SHA-256", 0);
          expect(next.ok(), "循环覆盖创建流成功");
          if (next.ok()) destination = std::move(next.value());
        }
        destination = std::move(source);
        const auto destAfterEmptyMove = destination.digest(ctx);
        expect(!destAfterEmptyMove.ok() && destAfterEmptyMove.code() == OFSN_ERR_NOT_INITIALIZED,
               "空来源赋值目标返回未初始化");
        auto fresh = Stream::create(ctx, "SHA-256", 0);
        expect(fresh.ok(), "重建 destination 成功");
        if (fresh.ok()) {
          destination = std::move(fresh.value());
          auto* self = &destination;
          destination = std::move(*self);
          constexpr auto emptyDigest = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
          const auto selfRes = destination.digest(ctx);
          expect(selfRes.ok() && toHex(selfRes.value()) == emptyDigest, "self move assignment 保留资源");
          const auto repeatRes = destination.digest(ctx);
          expect(!repeatRes.ok() && repeatRes.code() == OFSN_CRYPTO_STREAM_ERR_INVALID_STATE,
                 "终态资源返回 INVALID_STATE");
          destination.dispose();
        }
        auto fresh2 = Stream::create(ctx, "SHA-256", 0);
        expect(fresh2.ok(), "重建 move constructor 测试流成功");
        if (fresh2.ok()) {
          destination = std::move(fresh2.value());
          auto moved = std::move(destination);
          constexpr auto emptyDigest = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
          const auto movedRes = moved.digest(ctx);
          expect(movedRes.ok() && toHex(movedRes.value()) == emptyDigest, "move constructor 转移既有资源");
          const auto oldDestRes = destination.digest(ctx);
          expect(!oldDestRes.ok() && oldDestRes.code() == OFSN_ERR_NOT_INITIALIZED,
                 "move constructor 来源返回未初始化");
        }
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
      auto abandonedCreated = Stream::create(ctx, "SHA-256", 0);
      expect(abandonedCreated.ok(), "创建 ownerCleanup 检验流成功");
      if (abandonedCreated.ok()) {
        auto abandoned = std::move(abandonedCreated.value());
        expect(ofsn_crypto_stream_owner_cleanup() == OFSN_OK, "Runtime owner cleanup 回收 SDK abandoned 资源");
        const auto afterCleanup = abandoned.digest(ctx);
        expect(!afterCleanup.ok() && afterCleanup.code() == OFSN_ERR_NOT_INITIALIZED,
               "owner cleanup 后旧 SDK 返回未初始化");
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
