#ifndef OPENFSN_OFSL_CPP_RUNTIME_OFSN_ALLOCATOR_STORAGE_HPP_
#define OPENFSN_OFSL_CPP_RUNTIME_OFSN_ALLOCATOR_STORAGE_HPP_

// @aiep ofsl-ofstd-v0-1-0-foundation-ssot-plan#feature/foundation-intake

#include "ofsn_alloc.h"

#include <cstddef>
#include <cstdint>
#include <new>
#include <string>
#include <vector>

namespace ofsl::ofstd {

// Runtime 拥有 ofsn_alloc/ofsn_free；保留 ofsl::ofstd 命名以保持现有存储类型。
template <typename T>
class OfsnAllocator {
public:
  using value_type = T;

  OfsnAllocator() noexcept = default;
  template <typename U>
  OfsnAllocator(const OfsnAllocator<U>&) noexcept {}

  [[nodiscard]] T* allocate(std::size_t count) {
    if (count > static_cast<std::size_t>(UINT64_MAX) / sizeof(T)) throw std::bad_alloc();
    void* storage = ofsn_alloc(static_cast<std::uint64_t>(count * sizeof(T)));
    if (storage == nullptr && count != 0) throw std::bad_alloc();
    return static_cast<T*>(storage);
  }

  void deallocate(T* storage, std::size_t) noexcept { ofsn_free(storage); }

  template <typename U>
  bool operator==(const OfsnAllocator<U>&) const noexcept { return true; }
};

// C++ Runtime 与 Core 共用同一存储类型，字节容器始终使用 Runtime 分配器。
using ByteStorage = std::vector<std::uint8_t, OfsnAllocator<std::uint8_t>>;
using TextStorage = std::basic_string<char>;

}  // namespace ofsl::ofstd

#endif  // OPENFSN_OFSL_CPP_RUNTIME_OFSN_ALLOCATOR_STORAGE_HPP_
