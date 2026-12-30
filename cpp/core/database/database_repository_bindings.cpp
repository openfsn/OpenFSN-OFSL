// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-provider
// 将仓储操作的值绑定到 SOCI statement。
#include "database_repository_sql.hpp"

#include <soci/blob.h>
#include <soci/blob-exchange.h>

#include <algorithm>
#include <cmath>
#include <limits>
#include <set>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace ofsl::database {
namespace {

bool validBindingName(std::string_view value) noexcept {
  if (value.empty()) return false;
  const auto first = static_cast<unsigned char>(value.front());
  if (!((first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z') || first == '_')) return false;
  for (const auto raw : value) {
    const auto c = static_cast<unsigned char>(raw);
    if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return false;
  }
  return true;
}

runtime::DatabaseValueTag parseValueTag(const Json& value) {
  if (value.kind == Json::Kind::signed_integer && value.signedValue >= 1 && value.signedValue <= 10)
    return static_cast<runtime::DatabaseValueTag>(value.signedValue);
  if (value.kind == Json::Kind::unsigned_integer && value.unsignedValue >= 1 && value.unsignedValue <= 10)
    return static_cast<runtime::DatabaseValueTag>(value.unsignedValue);
  return runtime::DatabaseValueTag::Null;
}

}  // namespace

const Json* repositoryFindMember(const Json& object, std::string_view name) noexcept {
  if (object.kind != Json::Kind::object) return nullptr;
  const auto found = std::find_if(object.members.begin(), object.members.end(), [&](const auto& member) {
    return member.first == name;
  });
  return found == object.members.end() ? nullptr : &found->second;
}

bool repositoryValidBindingName(std::string_view value) noexcept {
  return validBindingName(value);
}

bool repositoryIsTextTag(runtime::DatabaseValueTag tag) noexcept {
  return tag == runtime::DatabaseValueTag::Text || tag == runtime::DatabaseValueTag::DecimalText
      || tag == runtime::DatabaseValueTag::Date || tag == runtime::DatabaseValueTag::UtcDateTime;
}

bool repositoryIsValidDecimalText(std::string_view text) noexcept {
  if (text.empty() || text.size() > 64) return false;
  std::size_t pos = 0;
  if (text[pos] == '+' || text[pos] == '-') ++pos;
  if (pos >= text.size()) return false;
  const std::size_t intStart = pos;
  while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') ++pos;
  if (pos == intStart) return false;
  std::size_t sigStart = intStart;
  while (sigStart < pos && text[sigStart] == '0') ++sigStart;
  const std::size_t sigIntDigits = pos - sigStart;
  std::size_t fracDigits = 0;
  if (pos < text.size()) {
    if (text[pos] != '.') return false;
    ++pos;
    const std::size_t fracStart = pos;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') ++pos;
    if (pos == fracStart || pos != text.size()) return false;
    fracDigits = pos - fracStart;
  }
  return sigIntDigits <= 28 && fracDigits <= 10 && (sigIntDigits + fracDigits) <= 38;
}

struct RepositoryParameterBindings::Value final {
  std::string name;
  runtime::DatabaseValueTag tag = runtime::DatabaseValueTag::Null;
  soci::indicator indicator = soci::i_null;
  std::int32_t boolean = 0;
  std::int64_t integer = 0;
  std::uint64_t unsignedInteger = 0;
  double real = 0;
  std::string text;
  ofstd::ByteStorage bytes;
  std::unique_ptr<soci::blob> blob;
  soci::session* blobSession = nullptr;
};

RepositoryParameterBindings::RepositoryParameterBindings() noexcept = default;
RepositoryParameterBindings::~RepositoryParameterBindings() noexcept = default;
RepositoryParameterBindings::RepositoryParameterBindings(RepositoryParameterBindings&&) noexcept = default;
RepositoryParameterBindings& RepositoryParameterBindings::operator=(RepositoryParameterBindings&&) noexcept = default;

ofsn_status_t RepositoryParameterBindings::initialize(
    const std::vector<runtime::DatabaseValueDefinition>& definitions, const Json& values,
    const Limits& limits, const std::vector<std::string>& bindingNames,
    ofsn_status_t limitExceededStatus) noexcept {
  return boundary([&]() -> ofsn_status_t {
    if (values.kind != Json::Kind::object || definitions.size() > static_cast<std::size_t>(limits.maxParameters)
        || (!bindingNames.empty() && bindingNames.size() != definitions.size())
        || values.members.size() != definitions.size()) return OFSN_ERR_INVALID_ARG;

    std::vector<std::unique_ptr<Value>> staged;
    staged.reserve(definitions.size());
    std::set<std::string> names;
    std::uint64_t bindBytes = 0;
    for (std::size_t i = 0; i < definitions.size(); ++i) {
      const auto& definition = definitions[i];
      const auto& name = bindingNames.empty() ? definition.id : bindingNames[i];
      if (!repositoryValidBindingName(name) || !names.insert(name).second) return OFSN_ERR_INVALID_ARG;
      const auto* carrier = repositoryFindMember(values, definition.id);
      if (!carrier || carrier->kind != Json::Kind::object || carrier->members.size() != 10) return OFSN_ERR_INVALID_ARG;
      const auto& encodedTag = ofstd::canonicalJsonMember(*carrier, "tag");
      const auto actualTag = parseValueTag(encodedTag);
      const bool validTag = (encodedTag.kind == Json::Kind::signed_integer && encodedTag.signedValue >= 1 && encodedTag.signedValue <= 10)
          || (encodedTag.kind == Json::Kind::unsigned_integer && encodedTag.unsignedValue >= 1 && encodedTag.unsignedValue <= 10);
      if (!validTag) return OFSN_ERR_INVALID_ARG;
      if (actualTag != definition.tag && !(actualTag == runtime::DatabaseValueTag::Null && definition.nullable))
        return OFSN_ERR_INVALID_ARG;

      auto value = std::make_unique<Value>();
      value->name = name;
      value->tag = definition.tag;
      value->indicator = actualTag == runtime::DatabaseValueTag::Null ? soci::i_null : soci::i_ok;
      const auto payload = [&](const char* key) -> const Json& { return ofstd::canonicalJsonMember(*carrier, key); };
      const auto isNull = [&](const char* key) { return payload(key).kind == Json::Kind::null_value; };
      const auto expectedPayload = [&](const char* active) {
        static constexpr const char* keys[] = {"boolValue","int64Value","uint64Value","float64Value","textValue",
            "bytesValue","decimalValue","dateValue","utcDateTimeValue"};
        for (const auto* key : keys) if ((active && std::string_view(key) == active) != !isNull(key)) return false;
        return true;
      };
      if (actualTag == runtime::DatabaseValueTag::Null) {
        if (!expectedPayload(nullptr)) return OFSN_ERR_INVALID_ARG;
      } else if (definition.tag == runtime::DatabaseValueTag::Bool) {
        if (!expectedPayload("boolValue") || payload("boolValue").kind != Json::Kind::boolean) return OFSN_ERR_INVALID_ARG;
        value->boolean = payload("boolValue").booleanValue ? 1 : 0;
        if (sizeof(value->boolean) > static_cast<std::uint64_t>(limits.maxBindBytes)
            || bindBytes > static_cast<std::uint64_t>(limits.maxBindBytes) - sizeof(value->boolean)) return limitExceededStatus;
        bindBytes += sizeof(value->boolean);
      } else if (definition.tag == runtime::DatabaseValueTag::Int64) {
        if (!expectedPayload("int64Value")
            || !repositoryReadSignedInteger(payload("int64Value"), &value->integer)) return OFSN_ERR_INVALID_ARG;
        if (sizeof(value->integer) > static_cast<std::uint64_t>(limits.maxBindBytes)
            || bindBytes > static_cast<std::uint64_t>(limits.maxBindBytes) - sizeof(value->integer)) return limitExceededStatus;
        bindBytes += sizeof(value->integer);
      } else if (definition.tag == runtime::DatabaseValueTag::UInt64) {
        if (!expectedPayload("uint64Value")
            || !repositoryReadUnsignedInteger(payload("uint64Value"), &value->unsignedInteger)) return OFSN_ERR_INVALID_ARG;
        if (value->unsignedInteger > static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)()))
          return OFSN_ERR_NOT_SUPPORTED;
        if (sizeof(value->unsignedInteger) > static_cast<std::uint64_t>(limits.maxBindBytes)
            || bindBytes > static_cast<std::uint64_t>(limits.maxBindBytes) - sizeof(value->unsignedInteger)) return limitExceededStatus;
        bindBytes += sizeof(value->unsignedInteger);
      } else if (definition.tag == runtime::DatabaseValueTag::Float64) {
        if (!expectedPayload("float64Value") || payload("float64Value").kind != Json::Kind::number
            || !std::isfinite(payload("float64Value").numberValue)) return OFSN_ERR_INVALID_ARG;
        value->real = payload("float64Value").numberValue;
        if (sizeof(value->real) > static_cast<std::uint64_t>(limits.maxBindBytes)
            || bindBytes > static_cast<std::uint64_t>(limits.maxBindBytes) - sizeof(value->real)) return limitExceededStatus;
        bindBytes += sizeof(value->real);
      } else if (repositoryIsTextTag(definition.tag)) {
        const auto* active = definition.tag == runtime::DatabaseValueTag::Text ? "textValue"
            : definition.tag == runtime::DatabaseValueTag::DecimalText ? "decimalValue"
            : definition.tag == runtime::DatabaseValueTag::Date ? "dateValue" : "utcDateTimeValue";
        if (!expectedPayload(active) || payload(active).kind != Json::Kind::string) return OFSN_ERR_INVALID_ARG;
        value->text = payload(active).stringValue;
        if (definition.tag == runtime::DatabaseValueTag::DecimalText
            && !repositoryIsValidDecimalText(value->text)) return OFSN_ERR_INVALID_ARG;
        const auto allowed = (std::min)(definition.maximumBytes, static_cast<std::uint64_t>(limits.maxValueBytes));
        if (value->text.size() > allowed || value->text.size() > static_cast<std::uint64_t>(limits.maxBindBytes)
            || bindBytes > static_cast<std::uint64_t>(limits.maxBindBytes) - value->text.size())
          return limitExceededStatus;
        bindBytes += value->text.size();
      } else if (definition.tag == runtime::DatabaseValueTag::Bytes) {
        if (!expectedPayload("bytesValue") || payload("bytesValue").kind != Json::Kind::bytes)
          return OFSN_ERR_INVALID_ARG;
        value->bytes = payload("bytesValue").bytesValue;
        const auto allowed = (std::min)(definition.maximumBytes, static_cast<std::uint64_t>(limits.maxValueBytes));
        if (value->bytes.size() > allowed || value->bytes.size() > static_cast<std::uint64_t>(limits.maxBindBytes)
            || bindBytes > static_cast<std::uint64_t>(limits.maxBindBytes) - value->bytes.size())
          return limitExceededStatus;
        bindBytes += value->bytes.size();
      } else {
        return OFSN_ERR_NOT_SUPPORTED;
      }
      if (actualTag == runtime::DatabaseValueTag::Null && !definition.nullable) return OFSN_ERR_INVALID_ARG;
      staged.push_back(std::move(value));
    }
    values_ = std::move(staged);
    bindBytes_ = bindBytes;
    return OFSN_OK;
  });
}

void RepositoryParameterBindings::exchange(soci::statement& statement, soci::session& connection) const {
  for (const auto& value : values_) {
    switch (value->tag) {
      case runtime::DatabaseValueTag::Bool: statement.exchange(soci::use(value->boolean, value->indicator, value->name)); break;
      case runtime::DatabaseValueTag::Int64: statement.exchange(soci::use(value->integer, value->indicator, value->name)); break;
      case runtime::DatabaseValueTag::UInt64: statement.exchange(soci::use(value->unsignedInteger, value->indicator, value->name)); break;
      case runtime::DatabaseValueTag::Float64: statement.exchange(soci::use(value->real, value->indicator, value->name)); break;
      case runtime::DatabaseValueTag::Text: case runtime::DatabaseValueTag::DecimalText:
      case runtime::DatabaseValueTag::Date: case runtime::DatabaseValueTag::UtcDateTime:
        statement.exchange(soci::use(value->text, value->indicator, value->name)); break;
      case runtime::DatabaseValueTag::Bytes:
        if (value->blobSession && value->blobSession != &connection)
          throw std::invalid_argument("SOCI BLOB binding cannot change sessions");
        if (!value->blob) {
          value->blob = std::make_unique<soci::blob>(connection);
          value->blobSession = &connection;
          if (value->indicator == soci::i_ok && !value->bytes.empty()) {
            const auto written = value->blob->write_from_start(value->bytes.data(), value->bytes.size());
            if (written != value->bytes.size()) throw std::runtime_error("SOCI BLOB binding was short-written");
          }
        }
        statement.exchange(soci::use(*value->blob, value->indicator, value->name));
        break;
      case runtime::DatabaseValueTag::Null: break;
    }
  }
}

}  // namespace ofsl::database
