// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-pcre2-integration
#ifndef OPENFSN_OFSL_CPP_CORE_REGEXP_REGEXP_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_REGEXP_REGEXP_CORE_H_

// Regexp Core 对外值类型与生成 C ABI 锚点声明；三端共用 QuickJS-ng libregexp 唯一引擎。

#include "ofsn_regexp.h"

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <vector>

namespace ofsl::regexp {

// 正则表达式编译与执行预算选项；任意字段为 std::nullopt 时采用 Spec 0001 默认值。
struct RegExpOptions final {
  std::optional<std::uint32_t> matchLimit;
  std::optional<std::uint32_t> depthLimit;
  std::optional<std::uint32_t> heapLimitKiB;
  std::optional<std::uint32_t> maxOutputBytes;
};

// 单次正则匹配结果，严格区分未参与捕获（nullopt）与空串（""）。
struct RegExpMatch final {
  bool matched = false;
  std::string fullMatch;
  std::uint32_t index = 0;
  std::uint32_t endIndex = 0;
  std::uint32_t startUtf8 = 0;
  std::uint32_t endUtf8 = 0;
  std::vector<std::optional<std::string>> groups;
  std::optional<std::map<std::string, std::optional<std::string>>> namedGroups;
  std::vector<std::string> groupNames;
  std::vector<std::int32_t> indices;
  std::uint32_t nextIndex = 0;
};

// 无状态分页 matchAll 返回页。
struct RegExpMatchPage final {
  std::vector<RegExpMatch> matches;
  std::uint32_t nextIndex = 0;
  bool done = true;
};

// 无状态分页 split 返回页。
struct RegExpSplitPage final {
  std::vector<std::optional<std::string>> items;
  std::uint32_t nextIndex = 0;
  bool done = true;
};

// 以下 10 个锚点由 Generator 生成的 regexp_c_api.part-002.cpp 直接调用，严禁抛出 C++ 异常。
ofsn_status_t compile(
    const char* pattern, std::uint64_t pattern_len,
    const char* flags, std::uint64_t flags_len,
    const std::uint8_t* options, std::uint64_t options_len,
    ofsn_regexp_t** out_handle) noexcept;

ofsn_status_t dispose(ofsn_regexp_t* handle) noexcept;

ofsn_status_t ownerCleanup() noexcept;

ofsn_status_t test(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t exec(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t matchAll(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    const std::uint8_t* max_matches, std::uint64_t max_matches_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t search(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t replace(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const char* replacement, std::uint64_t replacement_len,
    std::int32_t replace_all,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t split(
    ofsn_regexp_t* handle,
    const char* input, std::uint64_t input_len,
    const std::uint8_t* limit, std::uint64_t limit_len,
    const std::uint8_t* start_utf16_index, std::uint64_t start_utf16_index_len,
    const std::uint8_t* max_items, std::uint64_t max_items_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

ofsn_status_t escape(
    const char* literal, std::uint64_t literal_len,
    std::uint8_t* out_buf, std::uint64_t out_cap, std::uint64_t* out_len) noexcept;

}  // namespace ofsl::regexp

#endif  // OPENFSN_OFSL_CPP_CORE_REGEXP_REGEXP_CORE_H_
