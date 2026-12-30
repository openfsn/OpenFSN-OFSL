// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// app_deeplink Core 公开契约类型与 C ABI 锚点声明（零未授权 STL、零异常）。
#ifndef OPENFSN_OFSL_CPP_CORE_APP_DEEPLINK_APP_DEEPLINK_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_APP_DEEPLINK_APP_DEEPLINK_CORE_H_

#include "../../c_api/ofsn_app_deeplink.h"
#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::app_deeplink {

// 深链白名单校验策略。
struct DeepLinkPolicy final {
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> allowedSchemes;
  ofsl::ofstd::Optional<ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>> allowedHosts;
  ofsl::ofstd::Optional<std::uint32_t> maxUriBytes;
  ofsl::ofstd::Optional<bool> allowCustomSchemes;
};

// 深链白名单校验与规范化脱敏结果。
struct DeepLinkValidationResult final {
  bool valid = false;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> scheme;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> host;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> path;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> query;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> redactedUri;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> rejectedReason;
};

// 受控外部深链打开结果。
struct DeepLinkOpenResult final {
  bool opened = false;
  ofsl::ofstd::TextStorage redactedUri;
  ofsl::ofstd::TextStorage scheme;
};

// 应用启动时捕获的脱敏初始深链信息。
struct InitialDeepLinkResult final {
  bool present = false;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> scheme;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> host;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> path;
  ofsl::ofstd::Optional<ofsl::ofstd::TextStorage> redactedUri;
};

ofsn_status_t validateUri(
    const char* raw_uri,
    std::uint64_t raw_uri_len,
    const std::uint8_t* policy,
    std::uint64_t policy_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t openExternal(
    const ofsn_context_t* context,
    const char* raw_uri,
    std::uint64_t raw_uri_len,
    const std::uint8_t* policy,
    std::uint64_t policy_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t getInitialLink(
    const ofsn_context_t* context,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::app_deeplink

#endif  // OPENFSN_OFSL_CPP_CORE_APP_DEEPLINK_APP_DEEPLINK_CORE_H_
