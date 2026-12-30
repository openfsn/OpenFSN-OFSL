// storage Native 受控持久化辅助：负责路径安全校验、防符号链接/reparse point 与原子落盘。
// @aiep ofsl-storage-plan-0001-overview#feature/core-real
#ifndef OFSL_STORAGE_PERSISTENCE_HPP
#define OFSL_STORAGE_PERSISTENCE_HPP

#include "../ofstd/ofstd_storage.h"

#include <cstddef>
#include <cstdint>
#include <string_view>

namespace ofsl::storage::persistence {

inline constexpr std::size_t kMaxPersistencePathBytes = 1024;
inline constexpr std::size_t kMaxContainerFileBytes = 64U * 1024U * 1024U;

enum class IoStatus : std::uint8_t {
  ok,
  invalid_argument,
  not_supported,
  resource_exhausted,
  io_error,
};

bool isSupported() noexcept;
bool validatePathSyntax(std::string_view path) noexcept;

IoStatus readContainerFile(
    std::string_view path,
    bool& exists,
    ofsl::ofstd::ByteStorage& output);

IoStatus writeContainerFileAtomic(
    std::string_view path,
    const ofsl::ofstd::ByteStorage& data);

}  // namespace ofsl::storage::persistence

#endif  // OFSL_STORAGE_PERSISTENCE_HPP
