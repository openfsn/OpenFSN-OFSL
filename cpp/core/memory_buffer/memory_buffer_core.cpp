// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
#include "memory_buffer_core.h"

#include <algorithm>
#include <limits>
#include <new>
#include <stdexcept>
#include <utility>

namespace ofsl::memory_buffer {
namespace {

std::size_t checkedSize(std::uint64_t value) {
  if (value > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) throw std::bad_alloc();
  return static_cast<std::size_t>(value);
}

std::uint64_t checkedAdd(std::uint64_t left, std::uint64_t right) {
  if (right > UINT64_MAX - left) throw std::bad_alloc();
  return left + right;
}

void secureZero(BufferStorage& bytes) noexcept {
  // volatile 写入用于阻止编译器删除安全清零。
  volatile std::uint8_t* cursor = bytes.data();
  for (std::size_t index = 0; index < bytes.size(); ++index) cursor[index] = 0;
}

std::int32_t compareBytes(const std::vector<std::uint8_t>& left, const std::vector<std::uint8_t>& right) {
  if (std::lexicographical_compare(left.begin(), left.end(), right.begin(), right.end())) return -1;
  if (std::lexicographical_compare(right.begin(), right.end(), left.begin(), left.end())) return 1;
  return 0;
}

}  // namespace

std::vector<std::uint8_t> MemoryBufferCore::bytesCopy(const std::vector<std::uint8_t>& input) const { return input; }
std::vector<std::uint8_t> MemoryBufferCore::bytesMove(const std::vector<std::uint8_t>& input) const { return input; }

std::vector<std::uint8_t> MemoryBufferCore::bytesFill(std::uint64_t length, std::uint32_t value) const {
  if (value > 0xffU) throw std::invalid_argument("fill byte out of range");
  return std::vector<std::uint8_t>(checkedSize(length), static_cast<std::uint8_t>(value));
}

std::int32_t MemoryBufferCore::bytesCompare(const std::vector<std::uint8_t>& left,
                                      const std::vector<std::uint8_t>& right) const {
  return compareBytes(left, right);
}

bool MemoryBufferCore::bytesEqual(const std::vector<std::uint8_t>& left,
                            const std::vector<std::uint8_t>& right) const {
  return left == right;
}

BytesFindResult MemoryBufferCore::bytesFind(const std::vector<std::uint8_t>& input,
                                      const std::vector<std::uint8_t>& needle,
                                      std::uint64_t startOffset) const {
  if (startOffset > input.size()) throw std::invalid_argument("start offset out of range");
  if (needle.empty()) return {true, startOffset};
  const auto begin = input.begin() + static_cast<std::ptrdiff_t>(startOffset);
  const auto position = std::search(begin, input.end(), needle.begin(), needle.end());
  if (position == input.end()) return {false, 0};
  return {true, static_cast<std::uint64_t>(position - input.begin())};
}

std::vector<std::uint8_t> MemoryBufferCore::bytesSecureZero(std::uint64_t length) const {
  return std::vector<std::uint8_t>(checkedSize(length), 0);
}

std::uint64_t MemoryBufferCore::bufferCreate(std::uint64_t maxSize) {
  checkedSize(maxSize);
  if (nextBufferHandle_ == 0) throw std::bad_alloc();
  const auto handle = nextBufferHandle_;
  buffers_.emplace(handle, BufferState(maxSize));
  ++nextBufferHandle_;
  return handle;
}

std::uint64_t MemoryBufferCore::bufferCreateCopy(const std::vector<std::uint8_t>& input,
                                           std::uint64_t maxSize) {
  checkedSize(maxSize);
  if (input.size() > maxSize) throw std::invalid_argument("initial buffer exceeds max size");
  if (nextBufferHandle_ == 0) throw std::bad_alloc();
  BufferState candidate(maxSize);
  candidate.bytes.assign(input.begin(), input.end());
  const auto handle = nextBufferHandle_;
  buffers_.emplace(handle, std::move(candidate));
  ++nextBufferHandle_;
  return handle;
}

void MemoryBufferCore::bufferDestroy(std::uint64_t handle) {
  auto iterator = buffers_.find(handle);
  if (iterator == buffers_.end()) throw std::invalid_argument("stale buffer");
  secureZero(iterator->second.bytes);
  buffers_.erase(iterator);
}

MemoryBufferCore::BufferState& MemoryBufferCore::requireBuffer(std::uint64_t handle) {
  auto iterator = buffers_.find(handle);
  if (iterator == buffers_.end()) throw std::invalid_argument("stale buffer");
  return iterator->second;
}

const MemoryBufferCore::BufferState& MemoryBufferCore::requireBuffer(std::uint64_t handle) const {
  auto iterator = buffers_.find(handle);
  if (iterator == buffers_.end()) throw std::invalid_argument("stale buffer");
  return iterator->second;
}

std::uint64_t MemoryBufferCore::bufferGetSize(std::uint64_t handle) const { return requireBuffer(handle).bytes.size(); }

std::uint64_t MemoryBufferCore::bufferGetCapacity(std::uint64_t handle) const {
  const auto& buffer = requireBuffer(handle);
  return std::min<std::uint64_t>(buffer.bytes.capacity(), buffer.maxSize);
}

std::uint64_t MemoryBufferCore::bufferGetMaxSize(std::uint64_t handle) const { return requireBuffer(handle).maxSize; }

void MemoryBufferCore::bufferClear(std::uint64_t handle) {
  auto& bytes = requireBuffer(handle).bytes;
  secureZero(bytes);
  bytes.clear();
}

void MemoryBufferCore::bufferReserve(std::uint64_t handle, std::uint64_t capacity) {
  auto& buffer = requireBuffer(handle);
  if (capacity > buffer.maxSize) throw std::invalid_argument("reserve exceeds max size");
  buffer.bytes.reserve(checkedSize(capacity));
}

void MemoryBufferCore::bufferResize(std::uint64_t handle, std::uint64_t size, std::uint32_t fill) {
  if (fill > 0xffU) throw std::invalid_argument("fill byte out of range");
  auto& buffer = requireBuffer(handle);
  if (size > buffer.maxSize) throw std::invalid_argument("resize exceeds max size");
  const auto target = checkedSize(size);
  if (target < buffer.bytes.size()) {
    volatile std::uint8_t* cursor = buffer.bytes.data();
    for (std::size_t index = target; index < buffer.bytes.size(); ++index) cursor[index] = 0;
  }
  buffer.bytes.resize(target, static_cast<std::uint8_t>(fill));
}

void MemoryBufferCore::bufferAssign(std::uint64_t handle, const std::vector<std::uint8_t>& input) {
  auto& buffer = requireBuffer(handle);
  if (input.size() > buffer.maxSize) throw std::invalid_argument("assign exceeds max size");
  BufferStorage candidate;
  candidate.assign(input.begin(), input.end());
  secureZero(buffer.bytes);
  buffer.bytes.swap(candidate);
  secureZero(candidate);
}

void MemoryBufferCore::bufferAppend(std::uint64_t handle, const std::vector<std::uint8_t>& input) {
  auto& buffer = requireBuffer(handle);
  const auto target = checkedAdd(buffer.bytes.size(), input.size());
  if (target > buffer.maxSize) throw std::bad_alloc();
  buffer.bytes.insert(buffer.bytes.end(), input.begin(), input.end());
}

void MemoryBufferCore::bufferInsert(std::uint64_t handle,
                              std::uint64_t offset,
                              const std::vector<std::uint8_t>& input) {
  auto& buffer = requireBuffer(handle);
  if (offset > buffer.bytes.size()) throw std::invalid_argument("insert offset out of range");
  const auto target = checkedAdd(buffer.bytes.size(), input.size());
  if (target > buffer.maxSize) throw std::invalid_argument("insert exceeds max size");
  buffer.bytes.insert(buffer.bytes.begin() + static_cast<std::ptrdiff_t>(offset), input.begin(), input.end());
}

void MemoryBufferCore::bufferErase(std::uint64_t handle, std::uint64_t offset, std::uint64_t length) {
  auto& buffer = requireBuffer(handle);
  if (offset > buffer.bytes.size() || length > buffer.bytes.size() - offset) {
    throw std::invalid_argument("erase range out of bounds");
  }
  const auto first = buffer.bytes.begin() + static_cast<std::ptrdiff_t>(offset);
  const auto last = first + static_cast<std::ptrdiff_t>(length);
  std::fill(first, last, std::uint8_t{0});
  buffer.bytes.erase(first, last);
}

std::vector<std::uint8_t> MemoryBufferCore::bufferRead(std::uint64_t handle,
                                                 std::uint64_t offset,
                                                 std::uint64_t requestedLength) const {
  const auto& buffer = requireBuffer(handle);
  if (offset > buffer.bytes.size() || requestedLength > buffer.bytes.size() - offset) {
    throw std::invalid_argument("read range out of bounds");
  }
  const auto first = buffer.bytes.begin() + static_cast<std::ptrdiff_t>(offset);
  return std::vector<std::uint8_t>(first, first + static_cast<std::ptrdiff_t>(requestedLength));
}

}  // namespace ofsl::memory_buffer
