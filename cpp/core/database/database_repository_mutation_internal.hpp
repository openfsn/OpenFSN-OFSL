#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_REPOSITORY_MUTATION_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_REPOSITORY_MUTATION_INTERNAL_HPP_

// 写入操作共享的 SQLite 类型转换和边界检查。
#include "database_repository_mutation.hpp"

#include <algorithm>
#include <charconv>
#include <sqlite3.h>
#include <string>
#include <string_view>
#include <system_error>
#include <type_traits>

namespace ofsl::database::repository_mutation_internal {

template <typename Integer>
inline bool parsePragmaInteger(std::string_view text, Integer& output) noexcept {
  static_assert(std::is_integral_v<Integer>);
  if (text.empty()) return false;
  Integer parsedValue = 0;
  const auto* const first = text.data();
  const auto* const last = first + text.size();
  const auto parsed = std::from_chars(first, last, parsedValue, 10);
  if (parsed.ec != std::errc{} || parsed.ptr != last) return false;
  output = parsedValue;
  return true;
}

inline const Json* findMember(const Json& value, std::string_view name) noexcept {
  if (value.kind != Json::Kind::object) return nullptr;
  const auto found = std::find_if(value.members.begin(), value.members.end(), [&](const auto& member) {
    return member.first == name;
  });
  return found == value.members.end() ? nullptr : &found->second;
}

inline Json textDatabaseValue(std::string_view value) {
  return Json::object({
      {"boolValue", Json{}}, {"bytesValue", Json{}}, {"dateValue", Json{}}, {"decimalValue", Json{}},
      {"float64Value", Json{}}, {"int64Value", Json{}},
      {"tag", Json::signedInteger(static_cast<std::int64_t>(runtime::DatabaseValueTag::Text))},
      {"textValue", Json::string(std::string(value))}, {"uint64Value", Json{}}, {"utcDateTimeValue", Json{}}});
}

class SqliteLengthLimitGuard final {
public:
  SqliteLengthLimitGuard(sqlite3* db, std::int32_t maximum) noexcept : db_(db) {
    if (!db_ || maximum <= 0) { db_ = nullptr; return; }
    original_ = sqlite3_limit(db_, SQLITE_LIMIT_LENGTH, -1);
    if (original_ <= 0) { db_ = nullptr; return; }
    const auto bounded = (std::min)(original_, maximum);
    if (bounded <= 0) { db_ = nullptr; return; }
    (void)sqlite3_limit(db_, SQLITE_LIMIT_LENGTH, bounded);
    ready_ = sqlite3_limit(db_, SQLITE_LIMIT_LENGTH, -1) == bounded;
    if (!ready_) (void)restore();
  }
  ~SqliteLengthLimitGuard() noexcept { if (ready_) (void)restore(); }
  SqliteLengthLimitGuard(const SqliteLengthLimitGuard&) = delete;
  SqliteLengthLimitGuard& operator=(const SqliteLengthLimitGuard&) = delete;
  bool ready() const noexcept { return ready_; }
  bool restore() noexcept {
    if (!db_ || original_ <= 0) return false;
    (void)sqlite3_limit(db_, SQLITE_LIMIT_LENGTH, original_);
    const bool restored = sqlite3_limit(db_, SQLITE_LIMIT_LENGTH, -1) == original_;
    db_ = nullptr;
    ready_ = false;
    return restored;
  }
private:
  sqlite3* db_ = nullptr;
  int original_ = 0;
  bool ready_ = false;
};

ofsn_status_t sqlStatus(const SqlPolicy& policy, const NativeBusyDeadline& busy,
    const Deadline& deadline) noexcept;
ofsn_status_t sqlStatus(int resultCode, const SqlPolicy& policy, const NativeBusyDeadline& busy,
    const Deadline& deadline) noexcept;
using CanonicalJsonValueEncoder = ofsn_status_t (*)(const Json&, std::uint8_t*, std::uint64_t,
    std::uint64_t*, const ofstd::JsonBudget&) noexcept;
inline Json entityMutationReceipt(std::int32_t outcome, std::int32_t commitState,
    const Json& affectedRows, const Json& id) {
  return Json::object({
      {"affectedRows", affectedRows},
      {"commitState", Json::signedInteger(commitState)},
      {"id", id},
      {"outcome", Json::signedInteger(outcome)}});
}
ofsn_status_t encodeReceipt(const Json& value, CanonicalJsonValueEncoder encoder,
    const Limits& limits, ofstd::ByteStorage* output) noexcept;
ofsn_status_t verifyPhysicalSafety(ofsn_database_session_t& session, const Deadline& deadline,
    NativeBusyDeadline& busy, const runtime::DatabaseOperationTarget& target, bool forInsert) noexcept;

}  // namespace ofsl::database::repository_mutation_internal
#endif
