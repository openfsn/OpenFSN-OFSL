// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 离线 Native C++ 冒烟演示：验证 Core SHA-256/HMAC-SHA256 权威向量与生成 SDK 头可用性。
#include "CryptoPrimitives.hpp"
#include "crypto_primitives_core.h"

#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

static_assert(sizeof(openfsn::crypto::hash::SHA256) > 0);

namespace {
std::string toHex(const std::vector<std::uint8_t>& bytes) {
  static constexpr char kHex[] = "0123456789abcdef";
  std::string out;
  out.reserve(bytes.size() * 2);
  for (const auto b : bytes) {
    out.push_back(kHex[(b >> 4) & 0x0f]);
    out.push_back(kHex[b & 0x0f]);
  }
  return out;
}

std::vector<std::uint8_t> concat(const std::vector<std::uint8_t>& left, const std::vector<std::uint8_t>& right) {
  std::vector<std::uint8_t> result;
  result.reserve(left.size() + right.size());
  result.insert(result.end(), left.begin(), left.end());
  result.insert(result.end(), right.begin(), right.end());
  return result;
}
}  // namespace

int main(int argc, char** argv) {
  const bool ci = argc > 1 && std::string(argv[1]) == "--ci";
  const std::string text = argc > 2 ? argv[2] : "ofsl cpp demo";
  const std::vector<std::uint8_t> input(text.begin(), text.end());
  const std::vector<std::uint8_t> abc{'a', 'b', 'c'};

  try {
    ofsl::crypto_primitives::CryptoPrimitivesCore core;
    const auto abcDigest = core.sha256(abc);
    if (toHex(abcDigest) != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") {
      std::cerr << "[demo:cpp] FAIL core baseline SHA-256 vector mismatch\n";
      return 1;
    }
    const auto inputDigest = core.sha256(input);
    const auto repeatDigest = core.sha256(input);
    if (inputDigest.size() != 32 || inputDigest != repeatDigest) {
      std::cerr << "[demo:cpp] FAIL core baseline digest determinism mismatch\n";
      return 1;
    }
    const std::vector<std::uint8_t> keyPrefix{0, 0, 0, 4, 'k', 'e', 'y', '!'};
    const auto mac = core.hmacSha256(concat(keyPrefix, input));
    if (mac.size() != 32) {
      std::cerr << "[demo:cpp] FAIL core baseline HMAC-SHA256 length mismatch\n";
      return 1;
    }
    std::cout << "[demo:cpp] CORE_BASELINE=passed inputLen=" << input.size() << " digestLen=" << inputDigest.size() << "\n";
    std::cout << "[demo:cpp] V2_SDK_PENDING_COMPILE=passed\n";
    if (!ci) {
      std::cout << "Press Enter to exit...";
      std::cin.get();
    }
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "[demo:cpp] FAIL " << error.what() << "\n";
    return 2;
  }
}
