// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1b-runtime-decouple-and-x509
// 内部共享最小 FIPS 180-4 SHA-256（纯头文件，不公开至 C ABI，不依赖 Botan）。
// 约束：零异常、零 STL 堆分配，满足 platform/runtime 严格隔离与双轨同源要求。
#ifndef OFSN_INTERNAL_SHA256_HPP
#define OFSN_INTERNAL_SHA256_HPP

#include "ofsn_l0_security.hpp"

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::runtime {

class InternalSha256 final {
public:
  InternalSha256() noexcept { reset(); }

  ~InternalSha256() noexcept { scrub(); }

  InternalSha256(const InternalSha256&) = delete;
  InternalSha256& operator=(const InternalSha256&) = delete;

  void reset() noexcept {
    state_[0] = UINT32_C(0x6a09e667);
    state_[1] = UINT32_C(0xbb67ae85);
    state_[2] = UINT32_C(0x3c6ef372);
    state_[3] = UINT32_C(0xa54ff53a);
    state_[4] = UINT32_C(0x510e527f);
    state_[5] = UINT32_C(0x9b05688c);
    state_[6] = UINT32_C(0x1f83d9ab);
    state_[7] = UINT32_C(0x5be0cd19);
    totalBytes_ = 0U;
    bufferLen_ = 0U;
    l0::secure_zero(buffer_, sizeof(buffer_));
  }

  void update(const std::uint8_t* data, const std::size_t len) noexcept {
    if (data == nullptr || len == 0U) return;
    totalBytes_ += static_cast<std::uint64_t>(len);
    std::size_t offset = 0U;

    if (bufferLen_ > 0U) {
      const std::size_t take = (len < (64U - bufferLen_)) ? len : (64U - bufferLen_);
      std::memcpy(buffer_ + bufferLen_, data, take);
      bufferLen_ += take;
      offset += take;
      if (bufferLen_ == 64U) {
        compressBlock(buffer_);
        bufferLen_ = 0U;
      }
    }

    while (offset + 64U <= len) {
      compressBlock(data + offset);
      offset += 64U;
    }

    if (offset < len) {
      const std::size_t rem = len - offset;
      std::memcpy(buffer_, data + offset, rem);
      bufferLen_ = rem;
    }
  }

  void final(std::uint8_t out[32]) noexcept {
    if (out == nullptr) {
      scrub();
      return;
    }
    const std::uint64_t totalBits = totalBytes_ << 3U;
    buffer_[bufferLen_++] = 0x80U;
    if (bufferLen_ > 56U) {
      while (bufferLen_ < 64U) buffer_[bufferLen_++] = 0U;
      compressBlock(buffer_);
      bufferLen_ = 0U;
    }
    while (bufferLen_ < 56U) buffer_[bufferLen_++] = 0U;
    storeBe64(buffer_ + 56U, totalBits);
    compressBlock(buffer_);

    for (std::size_t i = 0U; i < 8U; ++i) {
      storeBe32(out + i * 4U, state_[i]);
    }
    scrub();
  }

  void finalHex(char out[65]) noexcept {
    if (out == nullptr) {
      scrub();
      return;
    }
    std::uint8_t digest[32]{};
    final(digest);
    static constexpr char kHex[] = "0123456789abcdef";
    for (std::size_t i = 0U; i < 32U; ++i) {
      out[i * 2U] = kHex[(digest[i] >> 4U) & 0x0FU];
      out[i * 2U + 1U] = kHex[digest[i] & 0x0FU];
    }
    out[64] = '\0';
    l0::secure_zero(digest, sizeof(digest));
  }

private:
  static constexpr std::uint32_t rotr(const std::uint32_t x, const std::uint32_t n) noexcept {
    return (x >> n) | (x << (32U - n));
  }

  static std::uint32_t loadBe32(const std::uint8_t* const p) noexcept {
    return (static_cast<std::uint32_t>(p[0]) << 24U)
        | (static_cast<std::uint32_t>(p[1]) << 16U)
        | (static_cast<std::uint32_t>(p[2]) << 8U)
        | static_cast<std::uint32_t>(p[3]);
  }

  static void storeBe32(std::uint8_t* const p, const std::uint32_t v) noexcept {
    p[0] = static_cast<std::uint8_t>((v >> 24U) & 0xFFU);
    p[1] = static_cast<std::uint8_t>((v >> 16U) & 0xFFU);
    p[2] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
    p[3] = static_cast<std::uint8_t>(v & 0xFFU);
  }

  static void storeBe64(std::uint8_t* const p, const std::uint64_t v) noexcept {
    p[0] = static_cast<std::uint8_t>((v >> 56U) & 0xFFU);
    p[1] = static_cast<std::uint8_t>((v >> 48U) & 0xFFU);
    p[2] = static_cast<std::uint8_t>((v >> 40U) & 0xFFU);
    p[3] = static_cast<std::uint8_t>((v >> 32U) & 0xFFU);
    p[4] = static_cast<std::uint8_t>((v >> 24U) & 0xFFU);
    p[5] = static_cast<std::uint8_t>((v >> 16U) & 0xFFU);
    p[6] = static_cast<std::uint8_t>((v >> 8U) & 0xFFU);
    p[7] = static_cast<std::uint8_t>(v & 0xFFU);
  }

  void compressBlock(const std::uint8_t* const block) noexcept {
    static constexpr std::uint32_t kRoundConstants[64] = {
        0x428a2f98U, 0x71374491U, 0xb5c0fbcfU, 0xe9b5dba5U, 0x3956c25bU, 0x59f111f1U, 0x923f82a4U, 0xab1c5ed5U,
        0xd807aa98U, 0x12835b01U, 0x243185beU, 0x550c7dc3U, 0x72be5d74U, 0x80deb1feU, 0x9bdc06a7U, 0xc19bf174U,
        0xe49b69c1U, 0xefbe4786U, 0x0fc19dc6U, 0x240ca1ccU, 0x2de92c6fU, 0x4a7484aaU, 0x5cb0a9dcU, 0x76f988daU,
        0x983e5152U, 0xa831c66dU, 0xb00327c8U, 0xbf597fc7U, 0xc6e00bf3U, 0xd5a79147U, 0x06ca6351U, 0x14292967U,
        0x27b70a85U, 0x2e1b2138U, 0x4d2c6dfcU, 0x53380d13U, 0x650a7354U, 0x766a0abbU, 0x81c2c92eU, 0x92722c85U,
        0xa2bfe8a1U, 0xa81a664bU, 0xc24b8b70U, 0xc76c51a3U, 0xd192e819U, 0xd6990624U, 0xf40e3585U, 0x106aa070U,
        0x19a4c116U, 0x1e376c08U, 0x2748774cU, 0x34b0bcb5U, 0x391c0cb3U, 0x4ed8aa4aU, 0x5b9cca4fU, 0x682e6ff3U,
        0x748f82eeU, 0x78a5636fU, 0x84c87814U, 0x8cc70208U, 0x90befffaU, 0xa4506cebU, 0xbef9a3f7U, 0xc67178f2U,
    };

    std::uint32_t w[64]{};
    for (std::size_t i = 0U; i < 16U; ++i) {
      w[i] = loadBe32(block + i * 4U);
    }
    for (std::size_t i = 16U; i < 64U; ++i) {
      const std::uint32_t s0 = rotr(w[i - 15U], 7U) ^ rotr(w[i - 15U], 18U) ^ (w[i - 15U] >> 3U);
      const std::uint32_t s1 = rotr(w[i - 2U], 17U) ^ rotr(w[i - 2U], 19U) ^ (w[i - 2U] >> 10U);
      w[i] = w[i - 16U] + s0 + w[i - 7U] + s1;
    }

    std::uint32_t a = state_[0];
    std::uint32_t b = state_[1];
    std::uint32_t c = state_[2];
    std::uint32_t d = state_[3];
    std::uint32_t e = state_[4];
    std::uint32_t f = state_[5];
    std::uint32_t g = state_[6];
    std::uint32_t h = state_[7];

    for (std::size_t i = 0U; i < 64U; ++i) {
      const std::uint32_t s1 = rotr(e, 6U) ^ rotr(e, 11U) ^ rotr(e, 25U);
      const std::uint32_t ch = (e & f) ^ ((~e) & g);
      const std::uint32_t temp1 = h + s1 + ch + kRoundConstants[i] + w[i];
      const std::uint32_t s0 = rotr(a, 2U) ^ rotr(a, 13U) ^ rotr(a, 22U);
      const std::uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
      const std::uint32_t temp2 = s0 + maj;

      h = g;
      g = f;
      f = e;
      e = d + temp1;
      d = c;
      c = b;
      b = a;
      a = temp1 + temp2;
    }

    state_[0] += a;
    state_[1] += b;
    state_[2] += c;
    state_[3] += d;
    state_[4] += e;
    state_[5] += f;
    state_[6] += g;
    state_[7] += h;
    l0::secure_zero(w, sizeof(w));
  }

  void scrub() noexcept {
    l0::secure_zero(state_, sizeof(state_));
    l0::secure_zero(buffer_, sizeof(buffer_));
    totalBytes_ = 0U;
    bufferLen_ = 0U;
  }

  std::uint32_t state_[8]{};
  std::uint8_t buffer_[64]{};
  std::uint64_t totalBytes_ = 0U;
  std::size_t bufferLen_ = 0U;
};

}  // namespace ofsl::runtime

#endif  // OFSN_INTERNAL_SHA256_HPP
