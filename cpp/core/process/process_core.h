// @aiep ofsl-process-plan-0001-v2-19-ofsbt-system-layer-parity#feature/v219-process-module
#ifndef OPENFSN_OFSL_CPP_CORE_PROCESS_PROCESS_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_PROCESS_PROCESS_CORE_H_

// 生成器固定从该稳定路径接入 process Core；以下类型名与字段由生成的 canonical 编解码模板引用。
#include "../../runtime/ofsn_authority.h"
#include "../ofstd/ofstd_canonical_json.h"

#include <cstdint>
#include <optional>
#include <vector>

namespace ofsl::process {

struct ProcessStatus final {
  std::optional<std::int32_t> exitCode;
  std::uint32_t processId = 0;
  bool running = false;
  std::uint64_t startTimeMs = 0;
  bool terminatedByControl = false;
};

struct ProcessOutput final {
  std::vector<std::uint8_t> standardError;
  bool standardErrorTruncated = false;
  std::vector<std::uint8_t> standardOutput;
  bool standardOutputTruncated = false;
};

struct ProcessProbe final {
  bool exists = false;
  std::optional<std::uint64_t> startTimeMs;
};

}  // namespace ofsl::process

#endif
