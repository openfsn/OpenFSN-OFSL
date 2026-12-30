// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// WHY：该适配器仅桥接 crypto_jose 唯一 Core 实现，不承载第二套语义。

#include "crypto_jose_core.h"

namespace ofsl::crypto_jose {

ofsn_status_t jwsSignCompact(
    const char* algorithm, std::uint64_t algorithmLength,
    const char* headerJson, std::uint64_t headerJsonLength,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return jwsSignCompactCore(
      algorithm, algorithmLength, headerJson, headerJsonLength,
      payload, payloadLength, keyMaterial, keyMaterialLength,
      output, capacity, requiredLength);
}

ofsn_status_t jwsVerifyCompact(
    const char* compactJws, std::uint64_t compactJwsLength,
    const std::uint8_t* allowedAlgorithms, std::uint64_t allowedAlgorithmsLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return jwsVerifyCompactCore(
      compactJws, compactJwsLength, allowedAlgorithms, allowedAlgorithmsLength,
      keyMaterial, keyMaterialLength, output, capacity, requiredLength);
}

ofsn_status_t jwtVerifyCompact(
    const char* compactJwt, std::uint64_t compactJwtLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    const std::uint8_t* options, std::uint64_t optionsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return jwtVerifyCompactCore(
      compactJwt, compactJwtLength, keyMaterial, keyMaterialLength,
      options, optionsLength, output, capacity, requiredLength);
}

}  // namespace ofsl::crypto_jose
