// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// crypto_jose 单元唯一 Core 头：RFC 7515 Compact JWS 与 RFC 7519 Compact JWT 签名与验签。
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_JOSE_CRYPTO_JOSE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_JOSE_CRYPTO_JOSE_CORE_H_

#include "../ofstd/ofstd_storage.h"
#include "../../c_api/ofsn_crypto_jose.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::crypto_jose {

// 紧凑 JWS 验签结果。
struct JwsVerifyResult final {
  bool valid = false;
  ofsl::ofstd::TextStorage algorithm;
  ofsl::ofstd::TextStorage headerJson;
  ofsl::ofstd::TextStorage payloadBase64Url;
  ofsl::ofstd::TextStorage errorReason;
};

// JWT 验签与声明约束选项（显式传入时间窗与算法白名单）。
struct JwtVerifyOptions final {
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> allowedAlgorithms;
  std::uint64_t nowUnixSec = 0;
  std::uint32_t clockSkewSec = 0;
  ofsl::ofstd::TextStorage expectedIssuer;
  ofsl::ofstd::TextStorage expectedAudience;
  ofsl::ofstd::TextStorage expectedSubject;
};

// 紧凑 JWT 验签与声明校验结果。
struct JwtVerifyResult final {
  bool valid = false;
  ofsl::ofstd::TextStorage algorithm;
  ofsl::ofstd::TextStorage headerJson;
  ofsl::ofstd::TextStorage claimsJson;
  ofsl::ofstd::TextStorage errorReason;
};

// 内部核心实现入口（crypto_jose_core.cpp）。
ofsn_status_t jwsSignCompactCore(
    const char* algorithm, std::uint64_t algorithmLength,
    const char* headerJson, std::uint64_t headerJsonLength,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t jwsVerifyCompactCore(
    const char* compactJws, std::uint64_t compactJwsLength,
    const std::uint8_t* allowedAlgorithms, std::uint64_t allowedAlgorithmsLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t jwtVerifyCompactCore(
    const char* compactJwt, std::uint64_t compactJwtLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    const std::uint8_t* options, std::uint64_t optionsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

// Generator 锚点声明（crypto_jose_generated_core_anchor.cpp）。
ofsn_status_t jwsSignCompact(
    const char* algorithm, std::uint64_t algorithmLength,
    const char* headerJson, std::uint64_t headerJsonLength,
    const std::uint8_t* payload, std::uint64_t payloadLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t jwsVerifyCompact(
    const char* compactJws, std::uint64_t compactJwsLength,
    const std::uint8_t* allowedAlgorithms, std::uint64_t allowedAlgorithmsLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t jwtVerifyCompact(
    const char* compactJwt, std::uint64_t compactJwtLength,
    const std::uint8_t* keyMaterial, std::uint64_t keyMaterialLength,
    const std::uint8_t* options, std::uint64_t optionsLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

}  // namespace ofsl::crypto_jose

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_JOSE_CRYPTO_JOSE_CORE_H_
