// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_primitives 工具能力实现：恒定时间比较。

#include "crypto_primitives_internal.h"

#include <stdexcept>

namespace ofsl::crypto_primitives {

std::vector<std::uint8_t> CryptoPrimitivesCore::constantTimeEqual(const std::vector<std::uint8_t>& payload) const {
  if (payload.size() < 4) {
    throw std::invalid_argument("constantTimeEqual payload shorter than length prefix");
  }
  const std::uint32_t aLen = ofsl::ofstd::readU32Be(payload.data());
  if (static_cast<std::size_t>(4) + aLen > payload.size()) {
    throw std::invalid_argument("constantTimeEqual a length out of range");
  }
  const std::uint8_t* a = payload.data() + 4;
  const std::uint8_t* b = payload.data() + 4 + aLen;
  const std::size_t bLen = payload.size() - 4 - aLen;
  std::uint8_t diff = 0;
  const std::size_t total = payload.size() - 4;
  for (std::size_t i = 0; i < total; i += 1) {
    const std::uint8_t left = (i < aLen) ? a[i] : static_cast<std::uint8_t>(0);
    const std::uint8_t right = (i < bLen) ? b[i] : static_cast<std::uint8_t>(0);
    diff |= static_cast<std::uint8_t>(left ^ right);
  }
  diff |= static_cast<std::uint8_t>((aLen == bLen) ? 0 : 1);
  return {static_cast<std::uint8_t>(diff == 0 ? 0x01 : 0x00)};
}

}  // namespace ofsl::crypto_primitives
