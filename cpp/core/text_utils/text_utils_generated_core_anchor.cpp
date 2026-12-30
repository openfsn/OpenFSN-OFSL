// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
// WHY：该适配器仅桥接 text_utils 唯一 Core 实现，不承载第二套语义。

#include "text_utils_core.h"

namespace ofsl::text_utils {

ofsn_status_t formatTemplate(
    const char* pattern, std::uint64_t patternLength,
    const std::uint8_t* args, std::uint64_t argsLength,
    std::uint32_t maxWidth,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return formatTemplateCore(
      pattern, patternLength, args, argsLength, maxWidth, output, capacity, requiredLength);
}

ofsn_status_t diffLines(
    const char* beforeText, std::uint64_t beforeTextLength,
    const char* afterText, std::uint64_t afterTextLength,
    std::uint64_t cancelTokenId,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return diffLinesCore(
      beforeText, beforeTextLength, afterText, afterTextLength, cancelTokenId,
      output, capacity, requiredLength);
}

ofsn_status_t semverParse(
    const char* versionText, std::uint64_t versionTextLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return semverParseCore(versionText, versionTextLength, output, capacity, requiredLength);
}

ofsn_status_t semverCompare(
    const char* left, std::uint64_t leftLength,
    const char* right, std::uint64_t rightLength,
    std::int32_t* outValue) noexcept {
  return semverCompareCore(left, leftLength, right, rightLength, outValue);
}

ofsn_status_t semverSatisfies(
    const char* versionText, std::uint64_t versionTextLength,
    const char* rangeExpr, std::uint64_t rangeExprLength,
    std::int32_t* outValue) noexcept {
  return semverSatisfiesCore(versionText, versionTextLength, rangeExpr, rangeExprLength, outValue);
}

ofsn_status_t parseArgs(
    const std::uint8_t* args, std::uint64_t argsLength,
    const char* specJson, std::uint64_t specJsonLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* requiredLength) noexcept {
  return parseArgsCore(
      args, argsLength, specJson, specJsonLength, output, capacity, requiredLength);
}

}  // namespace ofsl::text_utils
