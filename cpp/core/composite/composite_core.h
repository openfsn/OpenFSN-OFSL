// @aiep ofsl-low-risk-ts-contract-closure-plan#feature/typed-sdk-targets
// composite 模块 C++ Core 声明：Plan 0017 product-delivery probe 的唯一手填语义层。
#ifndef OFSL_COMPOSITE_CORE_H
#define OFSL_COMPOSITE_CORE_H

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace ofsl::composite {

class CompositeCore final {
public:
  std::string projectProfile(
    const std::vector<std::uint8_t>& profile,
    const std::vector<std::uint8_t>& tags,
    const std::vector<std::uint8_t>& note
  );

  std::optional<std::string> maybeProfile(const std::vector<std::uint8_t>& profile);

private:
  static std::string toString(const std::vector<std::uint8_t>& bytes);
  static std::string extractField(const std::string& json, const std::string& field);
  static std::string appendObjectField(const std::string& objectJson, const std::string& key, const std::string& valueJson);
  static std::size_t countTopLevelArrayItems(const std::string& arrayJson);
  static bool isNullLiteral(const std::string& valueJson);
};

} // namespace ofsl::composite

#endif /* OFSL_COMPOSITE_CORE_H */
