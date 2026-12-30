// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
#pragma once
#include "../../pal/filesystem/filesystem_provider.hpp"

namespace ofsl::filesystem_io::detail {
// 整文件 I/O 只关闭一次；首个 I/O 错误优先，关闭失败时不发布结果计数。
inline ofsn_status_t readAndClose(pal::filesystem::File& file, uint8_t* staging,
    uint64_t length, uint64_t* outputCount) noexcept {
  uint64_t count = 0;
  const auto io = file.read(staging, length, 0, &count);
  const auto closed = file.close();
  if (io != OFSN_OK) return io;
  if (closed != OFSN_OK) return closed;
  *outputCount = count;
  return OFSN_OK;
}

inline ofsn_status_t writeAndClose(pal::filesystem::File& file, const uint8_t* data,
    uint64_t length, uint64_t* outputCount) noexcept {
  uint64_t count = 0;
  const auto io = file.write(data, length, 0, &count);
  const auto closed = file.close();
  if (io != OFSN_OK) return io;
  if (closed != OFSN_OK) return closed;
  *outputCount = count;
  return OFSN_OK;
}
}  // namespace ofsl::filesystem_io::detail
