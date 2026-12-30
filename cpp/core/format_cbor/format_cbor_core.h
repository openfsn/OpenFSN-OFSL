// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_cbor 纯计算 Core 公开契约类型与 C ABI 入口声明（RFC 8949 与硬件证明 CBOR 隔离提取、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_CBOR_FORMAT_CBOR_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_CBOR_FORMAT_CBOR_CORE_H_

#include "../../c_api/ofsn_format_cbor.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::format_cbor {

// CBOR 解码选项值类型。
struct CborDecodeOptions final {
  ofsl::ofstd::Optional<std::uint32_t> maxDepth;
  ofsl::ofstd::Optional<std::uint32_t> maxNodes;
  ofsl::ofstd::Optional<std::uint64_t> maxBytes;
  bool allowIndefiniteLength = false;
};

// CBOR 校验结果值类型。
struct CborValidationResult final {
  bool valid = false;
  std::uint32_t nodeCount = 0U;
  std::uint32_t maxDepthObserved = 0U;
  std::uint64_t consumedBytes = 0U;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorCode;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorMessage;
};

// 硬件证明 CBOR/COSE/WebAuthn/AppAttest 信封纯值提取结果（按值传递至 device_identity）。
struct CborAttestationEnvelope final {
  ofsl::ofstd::TextStorage format;
  ofsl::ofstd::TextStorage fmt;
  ofsl::ofstd::TextStorage authDataHex;
  ofsl::ofstd::TextStorage attStmtJson;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> x5cDerBase64List;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> signatureHex;
  ofsl::ofstd::Optional<std::int32_t> alg;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> credentialPublicKeyHex;
};

ofsn_status_t decode(
    const std::uint8_t* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t encode(
    const char* json_input,
    std::uint64_t json_input_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t validate(
    const std::uint8_t* input,
    std::uint64_t input_len,
    const std::uint8_t* options,
    std::uint64_t options_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t extractAttestationEnvelope(
    const std::uint8_t* cbor_bytes,
    std::uint64_t cbor_bytes_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::format_cbor

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_CBOR_FORMAT_CBOR_CORE_H_
