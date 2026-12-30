// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_NETWORK_HTTP_MIME_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_NETWORK_HTTP_MIME_INTERNAL_HPP_

// network_http MIME 与 Multipart 共享内部工具声明。

#include "network_http_core.h"

#include "../../runtime/ofsn_security_limits.h"

#include <cstddef>
#include <cstdint>

namespace ofsl::network_http::mime_detail {

inline constexpr std::uint64_t kMaxMimeInputBytes = 4096ULL;
inline constexpr std::uint64_t kHardMaxMultipartBytes = OFSN_LIMIT_HTTP_MAX_BODY_BYTES_HARD_MAX;

[[nodiscard]] char toLowerAscii(char ch) noexcept;
[[nodiscard]] bool isRfc9110TokenChar(unsigned char ch) noexcept;
[[nodiscard]] bool isOws(char ch) noexcept;
[[nodiscard]] bool hasDisallowedHeaderChars(const char* data, std::size_t len) noexcept;

[[nodiscard]] ofsn_status_t writeTwoPhaseOutput(
    const std::uint8_t* data,
    std::size_t size,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

[[nodiscard]] ofsn_status_t writeTwoPhaseCString(
    const char* text,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

[[nodiscard]] bool validateContentTypeSyntax(const char* data, std::size_t len) noexcept;

}  // namespace ofsl::network_http::mime_detail

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_NETWORK_HTTP_MIME_INTERNAL_HPP_
