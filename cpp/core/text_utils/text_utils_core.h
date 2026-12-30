// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// text_utils 单元唯一 Core 头：安全模板格式化、有界 Myers 行级 Diff、SemVer 2.0 与纯输入命令行参数解析。
#ifndef OPENFSN_OFSL_CPP_CORE_TEXT_UTILS_TEXT_UTILS_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_TEXT_UTILS_TEXT_UTILS_CORE_H_

#include "../ofstd/ofstd_storage.h"
#include "../../runtime/ofsn_status.h"

#include <cstdint>

namespace ofsl::text_utils {

// 行级差异对比单条变更块（op 取 equal / insert / delete）。
struct DiffHunk final {
  ofsl::ofstd::TextStorage op;
  std::uint32_t oldStart = 0;
  std::uint32_t newStart = 0;
  ofsl::ofstd::TextStorage line;
};

// 语义化版本 SemVer 2.0 解析结果。
struct SemVerInfo final {
  std::uint32_t major = 0;
  std::uint32_t minor = 0;
  std::uint32_t patch = 0;
  ofsl::ofstd::TextStorage prerelease;
  ofsl::ofstd::TextStorage buildMetadata;
  bool valid = false;
};

// 结构化命令行参数解析结果。
struct ParsedArgsResult final {
  ofsl::ofstd::TextStorage flagsJson;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> positionals;
  ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage> unknown;
};

// 内部核心实现入口（text_utils_format_core.cpp / text_utils_diff_semver_args_core.cpp）。
ofsn_status_t formatTemplateCore(
    const char* pattern, std::uint64_t patternLength,
    const std::uint8_t* args, std::uint64_t argsLength,
    std::uint32_t maxWidth,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t diffLinesCore(
    const char* beforeText, std::uint64_t beforeTextLength,
    const char* afterText, std::uint64_t afterTextLength,
    std::uint64_t cancelTokenId,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t semverParseCore(
    const char* versionText, std::uint64_t versionTextLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

ofsn_status_t semverCompareCore(
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::int32_t* outValue) noexcept;

ofsn_status_t semverSatisfiesCore(
    const char* versionText, std::uint64_t versionTextLength,
    const char* rangeExpr, std::uint64_t rangeExprLength,
    std::int32_t* outValue) noexcept;

ofsn_status_t parseArgsCore(
    const std::uint8_t* args, std::uint64_t argsLength,
    const char* specJson, std::uint64_t specJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

// Generator 锚点声明（text_utils_generated_core_anchor.cpp）。
ofsn_status_t formatTemplate(
    const char* pattern, std::uint64_t patternLength,
    const std::uint8_t* args, std::uint64_t argsLength,
    std::uint32_t maxWidth,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t diffLines(
    const char* beforeText, std::uint64_t beforeTextLength,
    const char* afterText, std::uint64_t afterTextLength,
    std::uint64_t cancelTokenId,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t semverParse(
    const char* versionText, std::uint64_t versionTextLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t semverCompare(
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::int32_t* outValue) noexcept;
ofsn_status_t semverSatisfies(
    const char* versionText, std::uint64_t versionTextLength,
    const char* rangeExpr, std::uint64_t rangeExprLength,
    std::int32_t* outValue) noexcept;
ofsn_status_t parseArgs(
    const std::uint8_t* args, std::uint64_t argsLength,
    const char* specJson, std::uint64_t specJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;

}  // namespace ofsl::text_utils

#endif  // OPENFSN_OFSL_CPP_CORE_TEXT_UTILS_TEXT_UTILS_CORE_H_
