#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_STORAGE_H_
#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_STORAGE_H_

// @aiep ofsl-ofstd-v0-4-0-value-collections-json-plan#feature/value-contract

#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <new>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "../../runtime/ofsn_allocator_storage.hpp"

namespace ofsl::ofstd {

// OFSTD 状态对象共用唯一跨边界分配器，避免各模块复制内存机制。
template <typename T>
using ValueStorage = std::vector<T>;

template <typename T>
using Optional = std::optional<T>;

template <typename T>
using UInt64Map = std::unordered_map<
    std::uint64_t,
    T>;

using UInt64Set = std::unordered_set<std::uint64_t>;

}  // namespace ofsl::ofstd

#endif
