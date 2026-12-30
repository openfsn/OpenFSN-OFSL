// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// Linux 环境变量只读 PAL：经 POSIX getenv 读取经 Core 白名单校验的变量。

#include "../environment_provider.hpp"

#include <cstdlib>
#include <cstring>

namespace ofsl::platform::pal {

ofsn_status_t readPlatformEnvironmentVariable(
    const char* name,
    std::size_t nameLen,
    std::int32_t* outSource,
    bool* outExists,
    char* outValue,
    std::size_t outCapacity,
    std::size_t* outValueLen) noexcept {
  if (outSource == nullptr || outExists == nullptr || outValueLen == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outSource = static_cast<std::int32_t>(CapabilitySource::LINUX);
  *outExists = false;
  *outValueLen = 0;
  if (name == nullptr || nameLen == 0 || nameLen > 256) return OFSN_ERR_INVALID_ARG;
  char keyBuf[257]{};
  std::memcpy(keyBuf, name, nameLen);
  keyBuf[nameLen] = '\0';
  const char* val = std::getenv(keyBuf);
  if (val == nullptr) {
    *outExists = false;
    return OFSN_OK;
  }
  *outExists = true;
  const std::size_t len = std::strlen(val);
  *outValueLen = len;
  if (len == 0) return OFSN_OK;
  if (outValue == nullptr || outCapacity < len) return OFSN_ERR_BUFFER_TOO_SMALL;
  std::memcpy(outValue, val, len);
  return OFSN_OK;
}

}  // namespace ofsl::platform::pal

#include "signals_runtime_pal.hpp"
