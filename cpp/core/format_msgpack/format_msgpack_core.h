// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
// format_msgpack 纯计算 Core 公开契约类型与 C ABI 入口声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_FORMAT_MSGPACK_FORMAT_MSGPACK_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_FORMAT_MSGPACK_FORMAT_MSGPACK_CORE_H_

#include "../../c_api/ofsn_format_msgpack.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::format_msgpack {

// MessagePack 解码选项值类型。
struct MsgpackDecodeOptions final {
  ofsl::ofstd::Optional<std::uint32_t> maxDepth;
  ofsl::ofstd::Optional<std::uint32_t> maxNodes;
  ofsl::ofstd::Optional<std::uint64_t> maxBytes;
};

// MessagePack 校验结果值类型。
struct MsgpackValidationResult final {
  bool valid = false;
  std::uint32_t nodeCount = 0U;
  std::uint32_t maxDepthObserved = 0U;
  std::uint64_t consumedBytes = 0U;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorCode;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> errorMessage;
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

}  // namespace ofsl::format_msgpack

#endif  // OPENFSN_OFSL_CPP_CORE_FORMAT_MSGPACK_FORMAT_MSGPACK_CORE_H_
