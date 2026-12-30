#ifndef OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_CANONICAL_JSON_VALUE_H_
#define OPENFSN_OFSL_CPP_CORE_OFSTD_OFSTD_CANONICAL_JSON_VALUE_H_

#include "ofstd_storage.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::ofstd {

// @aiep ofsl-language-plan-0002-v2-unified-translation#feature/core-v2
// WHY：类型树与校验/编解码分离，供 C++ Core 和生成胶水共享同一 owned JSON 值。
enum class CanonicalJsonTypeKind {
  null_value,
  boolean,
  int32,
  uint32,
  int64,
  uint64,
  float32,
  float64,
  string,
  bytes,
  enumeration,
  structure,
  array,
  map,
  set,
  optional,
  json_value,
};

struct CanonicalJsonTypeDescriptor;

struct CanonicalJsonFieldDescriptor final {
  std::string_view name;
  const CanonicalJsonTypeDescriptor* type;
};

struct CanonicalJsonTypeDescriptor final {
  CanonicalJsonTypeKind kind;
  std::string_view name;
  const CanonicalJsonTypeDescriptor* item = nullptr;
  const CanonicalJsonTypeDescriptor* key = nullptr;
  const CanonicalJsonTypeDescriptor* value = nullptr;
  const CanonicalJsonFieldDescriptor* fields = nullptr;
  std::size_t fieldCount = 0;
  const std::int64_t* enumValues = nullptr;
  std::size_t enumValueCount = 0;
  bool rejectUnknownFields = false;
};

struct CanonicalJsonValue final {
  enum class Kind { null_value, boolean, signed_integer, unsigned_integer, number, string, bytes, array, object };

  Kind kind = Kind::null_value;
  bool booleanValue = false;
  std::int64_t signedValue = 0;
  std::uint64_t unsignedValue = 0;
  double numberValue = 0;
  std::string stringValue;
  ByteStorage bytesValue;
  std::vector<CanonicalJsonValue> elements;
  std::vector<std::pair<std::string, CanonicalJsonValue>> members;

  static CanonicalJsonValue boolean(bool value) {
    CanonicalJsonValue result;
    result.kind = Kind::boolean;
    result.booleanValue = value;
    return result;
  }

  static CanonicalJsonValue signedInteger(std::int64_t value) {
    CanonicalJsonValue result;
    result.kind = Kind::signed_integer;
    result.signedValue = value;
    return result;
  }

  static CanonicalJsonValue unsignedInteger(std::uint64_t value) {
    CanonicalJsonValue result;
    result.kind = Kind::unsigned_integer;
    result.unsignedValue = value;
    return result;
  }

  static CanonicalJsonValue number(double value) {
    CanonicalJsonValue result;
    result.kind = Kind::number;
    result.numberValue = value;
    return result;
  }

  static CanonicalJsonValue string(std::string value) {
    CanonicalJsonValue result;
    result.kind = Kind::string;
    result.stringValue = std::move(value);
    return result;
  }

  static CanonicalJsonValue bytes(ByteStorage value) {
    CanonicalJsonValue result;
    result.kind = Kind::bytes;
    result.bytesValue = std::move(value);
    return result;
  }

  static CanonicalJsonValue array(std::vector<CanonicalJsonValue> value) {
    CanonicalJsonValue result;
    result.kind = Kind::array;
    result.elements = std::move(value);
    return result;
  }

  static CanonicalJsonValue object(std::vector<std::pair<std::string, CanonicalJsonValue>> value) {
    CanonicalJsonValue result;
    result.kind = Kind::object;
    result.members = std::move(value);
    return result;
  }

  static CanonicalJsonValue emptyArray() {
    CanonicalJsonValue result;
    result.kind = Kind::array;
    return result;
  }

  static CanonicalJsonValue emptyObject() {
    CanonicalJsonValue result;
    result.kind = Kind::object;
    return result;
  }

  static CanonicalJsonValue text(const char* data, std::size_t length) {
    return string(data == nullptr ? std::string() : std::string(data, length));
  }

  static CanonicalJsonValue text(const char* cstr) {
    return string(cstr == nullptr ? std::string() : std::string(cstr));
  }

  void pushElement(CanonicalJsonValue value) {
    if (kind != Kind::array) {
      *this = emptyArray();
    }
    elements.push_back(std::move(value));
  }

  void setMember(const char* key, std::size_t keyLength, CanonicalJsonValue value) {
    if (kind != Kind::object) {
      *this = emptyObject();
    }
    const std::string_view target = key == nullptr ? std::string_view() : std::string_view(key, keyLength);
    for (auto& entry : members) {
      if (entry.first == target) {
        entry.second = std::move(value);
        return;
      }
    }
    members.emplace_back(std::string(target), std::move(value));
  }

  void setMember(const char* key, CanonicalJsonValue value) {
    if (key == nullptr) {
      setMember("", 0U, std::move(value));
      return;
    }
    const std::string_view target(key);
    setMember(target.data(), target.size(), std::move(value));
  }

  const CanonicalJsonValue* findMember(const char* key) const noexcept {
    if (kind != Kind::object || key == nullptr) return nullptr;
    const std::string_view target(key);
    for (const auto& entry : members) {
      if (entry.first == target) return &entry.second;
    }
    return nullptr;
  }
};

inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonNullDescriptor{CanonicalJsonTypeKind::null_value, "null"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonBoolDescriptor{CanonicalJsonTypeKind::boolean, "bool"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonInt32Descriptor{CanonicalJsonTypeKind::int32, "int32"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonUInt32Descriptor{CanonicalJsonTypeKind::uint32, "uint32"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonInt64Descriptor{CanonicalJsonTypeKind::int64, "int64"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonUInt64Descriptor{CanonicalJsonTypeKind::uint64, "uint64"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonFloat32Descriptor{CanonicalJsonTypeKind::float32, "float32"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonFloat64Descriptor{CanonicalJsonTypeKind::float64, "float64"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonStringDescriptor{CanonicalJsonTypeKind::string, "string"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonBytesDescriptor{CanonicalJsonTypeKind::bytes, "bytes"};
inline constexpr CanonicalJsonTypeDescriptor kCanonicalJsonValueDescriptor{CanonicalJsonTypeKind::json_value, "json_value"};

}  // namespace ofsl::ofstd

#endif
