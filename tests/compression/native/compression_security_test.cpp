// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// FIX-12 安全回归测试：校验全算法 100:1 膨胀比压缩炸弹拦截与 zstd windowLogMax 24/27/28 门控。

#include "compression_core.h"
#include "compression_xz_bzip2_core.h"
#include "ofsn_status.h"

#include <zstd.h>

#include <cstdint>
#include <cstdio>
#include <vector>

namespace {

int gFailures = 0;

void expect(bool cond, const char* msg) {
  if (!cond) {
    std::printf("FAIL[compression_security]: %s\n", msg);
    ++gFailures;
  }
}

std::vector<std::uint8_t> callEncode(
    ofsn_status_t (*fn)(const std::uint8_t*, std::uint64_t, std::int32_t, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept,
    const std::vector<std::uint8_t>& input,
    std::int32_t param) {
  std::uint64_t outLen = 0;
  expect(fn(input.data(), input.size(), param, nullptr, 0, &outLen) == OFSN_OK, "encode len probe");
  std::vector<std::uint8_t> out(static_cast<std::size_t>(outLen));
  expect(fn(input.data(), input.size(), param, out.data(), out.size(), &outLen) == OFSN_OK, "encode fill");
  out.resize(static_cast<std::size_t>(outLen));
  return out;
}

}  // namespace

int main() {
  using namespace ofsl::compression;
  using namespace ofsl::compression_xz_bzip2;

  // 构造 4 KiB 不可压缩伪随机前缀 + 2 MiB 全零载荷（总解压缩 > 2 MiB > 1 MiB 阈值，
  // 压缩后体积约 4~6 KiB，真实膨胀比 ~350:1~500:1，严格落于默认 100:1 拦截与显式 10000:1 放行之间）。
  std::vector<std::uint8_t> bombPlain(4096U + 2U * 1024U * 1024U, 0x00U);
  std::uint32_t rngState = 0x13572468U;
  for (std::size_t i = 0U; i < 4096U; ++i) {
    rngState ^= rngState << 13U;
    rngState ^= rngState >> 17U;
    rngState ^= rngState << 5U;
    bombPlain[i] = static_cast<std::uint8_t>(rngState & 0xFFU);
  }
  const auto* const kJsonNull = reinterpret_cast<const std::uint8_t*>("null");
  constexpr std::uint64_t kJsonNullLen = 4ULL;
  std::vector<std::uint8_t> outBuf(4U * 1024U * 1024U);
  std::uint64_t outLen = 0U;

  // 1. gzip / raw-deflate / zlib 压缩炸弹在默认 100:1 下必须返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)
  {
    const auto gz = callEncode(&gzipEncodeCore, bombPlain, 9);
    expect(gz.size() * 100U < bombPlain.size(), "gzip 测试载荷必须满足 > 100:1 压缩比");
    expect(gzipDecodeCore(gz.data(), gz.size(), 16ULL << 20, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_RESOURCE_EXHAUSTED,
           "gzip 100:1 压缩炸弹必须被中止并返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)");
    expect(gzipDecodeWithRatioCore(gz.data(), gz.size(), 16ULL << 20, 10000ULL, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_OK && outLen == bombPlain.size(),
           "gzip 显式配置 maxRatio=10000 应正常解压");
    expect(gzipDecodeWithRatioCore(gz.data(), gz.size(), 16ULL << 20, 10001ULL, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_INVALID_ARG,
           "gzip maxRatio>10000 应返回 OFSN_ERR_INVALID_ARG (-2)");

    const auto df = callEncode(&deflateEncodeCore, bombPlain, 9);
    expect(deflateDecodeCore(df.data(), df.size(), 16ULL << 20, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_RESOURCE_EXHAUSTED,
           "deflate 100:1 压缩炸弹必须返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)");

    std::uint64_t zlLen = 0;
    expect(zlibEncodeCore(bombPlain.data(), bombPlain.size(), 9, kJsonNull, kJsonNullLen, nullptr, 0, &zlLen) == OFSN_OK,
           "zlib encode probe");
    std::vector<std::uint8_t> zl(static_cast<std::size_t>(zlLen));
    expect(zlibEncodeCore(bombPlain.data(), bombPlain.size(), 9, kJsonNull, kJsonNullLen, zl.data(), zl.size(), &zlLen) == OFSN_OK,
           "zlib encode fill");
    expect(zlibDecodeCore(zl.data(), zlLen, 16ULL << 20, kJsonNull, kJsonNullLen, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_RESOURCE_EXHAUSTED,
           "zlib 100:1 压缩炸弹必须返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)");
    expect(zlibDecodeWithRatioCore(zl.data(), zlLen, 16ULL << 20, 10000ULL, kJsonNull, kJsonNullLen, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_OK && outLen == bombPlain.size(),
           "zlib 显式配置 maxRatio=10000 应正常解压");

    // 流式 ZlibStream 同样校验累计 100:1 膨胀比
    ofsn_zlib_stream_t* zs = nullptr;
    expect(zlibStreamCreateCore(OFSN_COMPRESSION_ZLIB_MODE_ZLIB_DECOMPRESS, -1, 16ULL << 20, &zs) == OFSN_OK,
           "创建流式 zlib 解压器");
    expect(zlibStreamWriteCore(zs, zl.data(), zlLen) == OFSN_ERR_RESOURCE_EXHAUSTED,
           "流式 ZlibStream 写入 100:1 炸弹必须返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)");
    expect(zlibStreamDestroyCore(zs) == OFSN_OK, "清理流式句柄");
  }

  // 2. bzip2 / xz / brotli / zstd 压缩炸弹默认 100:1 拦截
  {
    const auto bz = callEncode(&bzip2EncodeCore, bombPlain, 9);
    expect(bzip2DecodeCore(bz.data(), bz.size(), 16ULL << 20, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_RESOURCE_EXHAUSTED,
           "bzip2 100:1 压缩炸弹必须返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)");
    expect(bzip2DecodeWithRatioCore(bz.data(), bz.size(), 16ULL << 20, 10000ULL, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_OK && outLen == bombPlain.size(),
           "bzip2 显式配置 maxRatio=10000 应正常解压");

    std::uint64_t xzLen = 0;
    expect(xzEncodeCore(bombPlain.data(), bombPlain.size(), 6U, nullptr, 0, &xzLen) == OFSN_OK, "xz encode probe");
    std::vector<std::uint8_t> xz(static_cast<std::size_t>(xzLen));
    expect(xzEncodeCore(bombPlain.data(), bombPlain.size(), 6U, xz.data(), xz.size(), &xzLen) == OFSN_OK, "xz encode fill");
    expect(xzDecodeCore(xz.data(), xzLen, 16ULL << 20, 0, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_RESOURCE_EXHAUSTED,
           "xz 100:1 压缩炸弹必须返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)");
    expect(xzDecodeWithRatioCore(xz.data(), xzLen, 16ULL << 20, 0, 10000ULL, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_OK && outLen == bombPlain.size(),
           "xz 显式配置 maxRatio=10000 应正常解压");

    std::uint64_t brLen = 0;
    expect(brotliEncodeCore(bombPlain.data(), bombPlain.size(), 9, 22, nullptr, 0, &brLen) == OFSN_OK, "br encode probe");
    std::vector<std::uint8_t> br(static_cast<std::size_t>(brLen));
    expect(brotliEncodeCore(bombPlain.data(), bombPlain.size(), 9, 22, br.data(), br.size(), &brLen) == OFSN_OK, "br encode fill");
    expect(brotliDecodeCore(br.data(), brLen, 16ULL << 20, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_RESOURCE_EXHAUSTED,
           "brotli 100:1 压缩炸弹必须返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)");
    expect(brotliDecodeWithRatioCore(br.data(), brLen, 16ULL << 20, 10000ULL, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_OK && outLen == bombPlain.size(),
           "brotli 显式配置 maxRatio=10000 应正常解压");

    std::uint64_t zsLen = 0;
    expect(zstdEncodeCore(bombPlain.data(), bombPlain.size(), 9, kJsonNull, kJsonNullLen, nullptr, 0, &zsLen) == OFSN_OK, "zstd encode probe");
    std::vector<std::uint8_t> zs(static_cast<std::size_t>(zsLen));
    expect(zstdEncodeCore(bombPlain.data(), bombPlain.size(), 9, kJsonNull, kJsonNullLen, zs.data(), zs.size(), &zsLen) == OFSN_OK, "zstd encode fill");
    expect(zstdDecodeCore(zs.data(), zsLen, 16ULL << 20, kJsonNull, kJsonNullLen, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_RESOURCE_EXHAUSTED,
           "zstd 100:1 压缩炸弹必须返回 OFSN_ERR_RESOURCE_EXHAUSTED (-6)");
    expect(zstdDecodeWithOptionsCore(zs.data(), zsLen, 16ULL << 20, 24U, 10000ULL, kJsonNull, kJsonNullLen, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_OK && outLen == bombPlain.size(),
           "zstd 显式配置 windowLogMax=24 + maxRatio=10000 应正常解压");
    expect(zstdDecodeWithOptionsCore(zs.data(), zsLen, 16ULL << 20, 27U, 10000ULL, kJsonNull, kJsonNullLen, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_OK && outLen == bombPlain.size(),
           "zstd 显式配置 windowLogMax=27 应准入");
    expect(zstdDecodeWithOptionsCore(zs.data(), zsLen, 16ULL << 20, 28U, 10000ULL, kJsonNull, kJsonNullLen, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_INVALID_ARG,
           "zstd windowLogMax=28 超硬顶必须返回 OFSN_ERR_INVALID_ARG (-2)");
    expect(zstdDecodeWithOptionsCore(zs.data(), zsLen, 16ULL << 20, 9U, 10000ULL, kJsonNull, kJsonNullLen, outBuf.data(), outBuf.size(), &outLen)
               == OFSN_ERR_INVALID_ARG,
           "zstd windowLogMax=9 低于下限必须返回 OFSN_ERR_INVALID_ARG (-2)");
  }

  std::printf(gFailures == 0 ? "COMPRESSION SECURITY TESTS PASSED\n" : "COMPRESSION SECURITY TESTS FAILED (%d)\n", gFailures);
  return gFailures == 0 ? 0 : 1;
}
