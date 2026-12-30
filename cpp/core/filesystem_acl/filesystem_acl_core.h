#ifndef OFSL_FILESYSTEM_ACL_CORE_H
#define OFSL_FILESYSTEM_ACL_CORE_H

// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// 文件系统私有 ACL 与安全临时文件核心接口声明。

#include "../ofstd/ofstd_storage.h"
#include "../../c_api/ofsn_filesystem_acl.h"

#include <cstdint>

namespace ofsl::filesystem_acl {

struct SyncPathRequest final {
  ofsl::ofstd::TextStorage uri;
};

struct MkstempRequest final {
  ofsl::ofstd::TextStorage prefixUri;
};

struct MkstempResult final {
  ofsl::ofstd::TextStorage uri;
};

struct CreatePrivateFileRequest final {
  ofsl::ofstd::TextStorage uri;
};

ofsn_status_t mkstemp(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const MkstempRequest& request,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t createPrivateFile(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const CreatePrivateFileRequest& request,
    const std::uint8_t* data, std::uint64_t data_len) noexcept;

ofsn_status_t verifyPrivateAccess(const ofsn_context_t* context, const std::uint8_t* owner,
    std::uint64_t owner_len, const SyncPathRequest& request) noexcept;

}  // namespace ofsl::filesystem_acl

#endif /* OFSL_FILESYSTEM_ACL_CORE_H */
