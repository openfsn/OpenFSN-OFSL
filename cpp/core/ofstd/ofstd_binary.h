#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_BINARY_H_
#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_BINARY_H_

// @aiep ofsl-development-crypto-commons-crypto-ofsl-replacement#feature/ofstd-binary-helper-reuse

#include "../binary/binary_core.h"
#include "ofsn_binary.h"

#include <cstdint>
#include <stdexcept>
#include <vector>

namespace ofsl::ofstd {

inline std::uint32_t readU32Be(const std::uint8_t* data) {
  ofsl::binary::BinaryCore context{};
  std::uint64_t payload = 0;
  std::uint64_t nextOffset = 0;
  const auto status = ofsl::binary::readNumeric(
      &context,
      data,
      4,
      0,
      OFSN_BINARY_TYPE_UINT32,
      OFSN_BINARY_BYTE_ORDER_BIG_ENDIAN,
      &payload,
      &nextOffset);
  if (status != OFSN_OK || nextOffset != 4) {
    throw std::invalid_argument("OFSTD Binary uint32 读取失败");
  }
  return static_cast<std::uint32_t>(payload);
}

template <class Allocator>
inline void appendU32Be(std::vector<std::uint8_t, Allocator>& output, std::uint32_t value) {
  ofsl::binary::BinaryCore context{};
  std::uint8_t encoded[4]{};
  std::uint64_t requiredLength = 0;
  const auto status = ofsl::binary::writeNumeric(
      &context,
      OFSN_BINARY_TYPE_UINT32,
      value,
      OFSN_BINARY_BYTE_ORDER_BIG_ENDIAN,
      encoded,
      sizeof(encoded),
      &requiredLength);
  if (status != OFSN_OK || requiredLength != sizeof(encoded)) {
    throw std::invalid_argument("OFSTD Binary uint32 写入失败");
  }
  output.insert(output.end(), encoded, encoded + requiredLength);
}

} // namespace ofsl::ofstd

#endif /* OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_BINARY_H_ */
