#ifndef OPENFSN_OFSL_CPP_CORE_PLATFORM_RUNTIME_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_PLATFORM_RUNTIME_CORE_H_

// @aiep ofsl-platform-v2-native-api-implementation-plan#feature/core-pal

#include "platform_query_common.h"
#include "../../pal/platform/runtime_info_provider.hpp"
#include "../../runtime/ofsn_context.h"

#include <cstdint>
#include <optional>
#include <stdexcept>

namespace ofsl::platform {

using RuntimeInfo = pal::RuntimeInfo;
using RuntimeQueryOptions = QueryOptions;

struct RuntimeInfoResult final {
  PlatformQueryMeta meta;
  RuntimeInfo data;
};

class RuntimeInfoError final : public std::runtime_error {
public:
  RuntimeInfoError(ofsn_status_t status, const char* message);

  [[nodiscard]] ofsn_status_t status() const noexcept;

private:
  ofsn_status_t status_;
};

class RuntimeCore final {
public:
  [[nodiscard]] RuntimeQueryOptions normalizeQuery(
      std::optional<RuntimeQueryOptions> query) const;
  [[nodiscard]] RuntimeQueryOptions normalizeQueryJson(
      const ofsl::ofstd::ByteStorage& query) const;
  [[nodiscard]] pal::RuntimeInfo normalize(
      pal::RuntimeInfo info) const;
  [[nodiscard]] RuntimeInfoResult query(
    std::optional<QueryOptions> query,
      const pal::RuntimeInfoProvider& provider) const;
  [[nodiscard]] ofsl::ofstd::ByteStorage encode(
      const RuntimeInfoResult& result) const;

  // WHY：保留内部 C-carrier 适配入口供未来生成 anchor 复用，不提前增加公开 C ABI。
  [[nodiscard]] ofsn_status_t queryJson(
      const std::uint8_t* queryBuf,
      std::uint64_t queryLen,
      const pal::RuntimeInfoProvider& provider,
      std::uint8_t* outBuf,
      std::uint64_t outCap,
      std::uint64_t* outLen) const noexcept;
};

}  // namespace ofsl::platform

namespace ofsl::platform {

// WHY：generated C API 只把 raw carrier 交给共享 Core，宿主实现由 PAL 工厂提供。
ofsn_status_t runtimeInfo(
    const ofsn_context_t* auth,
    const std::uint8_t* query,
    std::uint64_t query_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

}  // namespace ofsl::platform

namespace openfsn::platform {
using Coverage = ::ofsl::platform::Coverage;
using FieldIssue = ::ofsl::platform::FieldIssue;
using IssueReason = ::ofsl::platform::IssueReason;
using IssueSeverity = ::ofsl::platform::IssueSeverity;
using PlatformQueryMeta = ::ofsl::platform::PlatformQueryMeta;
using QueryOptions = ::ofsl::platform::QueryOptions;
using RuntimeCore = ::ofsl::platform::RuntimeCore;
using RuntimeInfoError = ::ofsl::platform::RuntimeInfoError;
using RuntimeInfo = ::ofsl::platform::RuntimeInfo;
using RuntimeInfoResult = ::ofsl::platform::RuntimeInfoResult;
using RuntimeQueryOptions = ::ofsl::platform::RuntimeQueryOptions;
using Visibility = ::ofsl::platform::Visibility;
using Source = ::ofsl::platform::Source;
}  // namespace openfsn::platform

#endif  // OPENFSN_OFSL_CPP_CORE_PLATFORM_RUNTIME_CORE_H_
