// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
#ifndef OPENFSN_OFSL_CPP_CORE_MEMORY_BUFFER_MEMORY_BUFFER_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_MEMORY_BUFFER_MEMORY_BUFFER_CORE_H_

#include <cstddef>
#include <cstdint>
#include <map>
#include <vector>

#include "../ofstd/ofstd_storage.h"

namespace ofsl::memory_buffer {

// Buffer 只保留领域别名，实际存储由 OFSTD 共享 owner 提供。
using BufferStorage = ofstd::ByteStorage;

struct BytesFindResult final {
  bool found;
  std::uint64_t offset;
};

class MemoryBufferCore final {
public:
  std::vector<std::uint8_t> bytesCopy(const std::vector<std::uint8_t>& input) const;
  std::vector<std::uint8_t> bytesMove(const std::vector<std::uint8_t>& input) const;
  std::vector<std::uint8_t> bytesFill(std::uint64_t length, std::uint32_t value) const;
  std::int32_t bytesCompare(const std::vector<std::uint8_t>& left, const std::vector<std::uint8_t>& right) const;
  bool bytesEqual(const std::vector<std::uint8_t>& left, const std::vector<std::uint8_t>& right) const;
  BytesFindResult bytesFind(const std::vector<std::uint8_t>& input,
                            const std::vector<std::uint8_t>& needle,
                            std::uint64_t startOffset) const;
  std::vector<std::uint8_t> bytesSecureZero(std::uint64_t length) const;

  std::uint64_t bufferCreate(std::uint64_t maxSize);
  std::uint64_t bufferCreateCopy(const std::vector<std::uint8_t>& input, std::uint64_t maxSize);
  void bufferDestroy(std::uint64_t handle);
  std::uint64_t bufferGetSize(std::uint64_t handle) const;
  std::uint64_t bufferGetCapacity(std::uint64_t handle) const;
  std::uint64_t bufferGetMaxSize(std::uint64_t handle) const;
  void bufferClear(std::uint64_t handle);
  void bufferReserve(std::uint64_t handle, std::uint64_t capacity);
  void bufferResize(std::uint64_t handle, std::uint64_t size, std::uint32_t fill);
  void bufferAssign(std::uint64_t handle, const std::vector<std::uint8_t>& input);
  void bufferAppend(std::uint64_t handle, const std::vector<std::uint8_t>& input);
  void bufferInsert(std::uint64_t handle, std::uint64_t offset, const std::vector<std::uint8_t>& input);
  void bufferErase(std::uint64_t handle, std::uint64_t offset, std::uint64_t length);
  std::vector<std::uint8_t> bufferRead(std::uint64_t handle,
                                       std::uint64_t offset,
                                       std::uint64_t requestedLength) const;

private:
  struct BufferState final {
    explicit BufferState(std::uint64_t limit) : maxSize(limit) {}
    std::uint64_t maxSize;
    BufferStorage bytes;
  };

  BufferState& requireBuffer(std::uint64_t handle);
  const BufferState& requireBuffer(std::uint64_t handle) const;

  std::uint64_t nextBufferHandle_ = 1;
  std::map<std::uint64_t, BufferState> buffers_;
};

std::int32_t bytesCopy(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t bytesMove(
    const std::uint8_t* input, std::uint64_t inputLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t bytesFill(
    std::uint64_t length, std::uint32_t value,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t bytesCompare(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::int32_t* value) noexcept;
std::int32_t bytesEqual(
    const std::uint8_t* left, std::uint64_t leftLength,
    const std::uint8_t* right, std::uint64_t rightLength,
    std::int32_t* value) noexcept;
std::int32_t bytesFind(
    const std::uint8_t* input, std::uint64_t inputLength,
    const std::uint8_t* needle, std::uint64_t needleLength,
    std::uint64_t startOffset, std::int32_t* found, std::uint64_t* offset) noexcept;
std::int32_t bytesSecureZero(
    std::uint64_t length,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
std::int32_t ownerCleanup() noexcept;

}  // namespace ofsl::memory_buffer

#endif
