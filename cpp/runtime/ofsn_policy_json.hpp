// @aiep ofsl-runtime-authorization-system-development-plan#feature/policy-runtime
#pragma once
#include "ofsn_status.h"
#include <cstdint>
#include <initializer_list>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
namespace ofsl::runtime::policy {
struct Failure final { ofsn_status_t status; };
[[noreturn]] inline void fail(ofsn_status_t status = OFSN_ERR_INVALID_ARG) { throw Failure{status}; }
struct Json final {
  // 普通策略只接受u64str；整数节点仅供编译目录机械读取使用。
  enum class Kind { Null, String, Number, Array, Object };
  Kind kind = Kind::Null;
  std::string text;
  std::vector<Json> array;
  std::vector<std::pair<std::string, Json>> object;
  const Json& at(std::string_view name) const;
  const Json* find(std::string_view name) const noexcept;
  void shape(std::initializer_list<std::string_view> required,
      std::initializer_list<std::string_view> optional = {}) const;
  const std::string& string() const;
  uint64_t number() const;
};
Json parse(const uint8_t* bytes, uint64_t length, uint64_t maximumBytes, uint64_t depth,
    uint64_t workingBytes, bool compiledCatalog = false);
std::string quote(std::string_view value);
std::string canonical(const Json& value);
bool uuid(std::string_view value) noexcept;
}
