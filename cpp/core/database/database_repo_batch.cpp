// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
// 仓储扩展：聚合查询、upsert 与按主键批量增删改。均复用既有受审计的单记录 DML 执行器，
// 在同一授权票据与同一受管事务内逐条执行，任一失败整批回滚。
#include "database_managed_common.hpp"

#include "database_mariadb_native.hpp"
#include "database_repository_mutation.hpp"
#include "database_session_internal.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstdlib>
#include <limits>
#include <set>

namespace ofsl::database {
namespace {

using namespace managed_ext;
using core_internal::RepositoryLease;
using core_internal::RepositorySnapshot;
using core_internal::SessionAuthSnapshot;
using runtime::DatabaseValueTag;

struct RepoContext final {
  RepositorySnapshot snapshot;
  SessionAuthSnapshot auth;
  const runtime::DatabaseEntity* entity = nullptr;
  runtime::DatabaseTarget catalog;
};

ofsn_status_t loadRepoContext(const ofsn_context_t* context, ofsn_database_repository_t* repository, RepositoryLease* lease,
    RepoContext* ctx) {
  if (lease->status() != OFSN_OK) return lease->status();
  (void)repository;
  auto status = core_internal::captureSessionAuthSnapshot(ctx->snapshot.sessionHandle, &ctx->auth);
  if (status != OFSN_OK) return status;
  status = runtime::databaseTarget(context, ctx->auth.logicalDatabaseId, &ctx->catalog);
  if (status != OFSN_OK) return status;
  if (ctx->catalog.schemaVersion != ctx->auth.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  if (!ctx->catalog.catalog) return OFSN_ERR_PERMISSION_DENIED;
  ctx->entity = runtime::databaseEntity(*ctx->catalog.catalog, ctx->snapshot.entityId);
  return ctx->entity ? OFSN_OK : OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
}

bool outputOk(std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) noexcept { return len && (out || !cap); }

bool isAsciiDigits(std::string_view text) noexcept {
  if (text.empty()) return false;
  for (const char ch : text) if (ch < '0' || ch > '9') return false;
  return true;
}

// 严格解析十进制整数字符串（允许尾部 .0 / .00... 零小数，拒绝非零小数），并执行 64 位溢出检查。
ofsn_status_t parseStrictDecimalInt64(std::string_view text, std::int64_t* output) noexcept {
  if (!output || text.empty()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  std::size_t pos = 0;
  bool negative = false;
  if (text[pos] == '-') { negative = true; ++pos; }
  else if (text[pos] == '+') { ++pos; }
  const std::size_t dot = text.find('.', pos);
  const std::string_view intPart = dot == std::string_view::npos ? text.substr(pos) : text.substr(pos, dot - pos);
  if (!isAsciiDigits(intPart)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  if (dot != std::string_view::npos) {
    const std::string_view fracPart = text.substr(dot + 1);
    if (!isAsciiDigits(fracPart)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    for (const char ch : fracPart) if (ch != '0') return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  std::uint64_t magnitude = 0;
  const auto parsed = std::from_chars(intPart.data(), intPart.data() + intPart.size(), magnitude, 10);
  if (parsed.ec == std::errc::result_out_of_range) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (parsed.ec != std::errc{} || parsed.ptr != intPart.data() + intPart.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  constexpr std::uint64_t maxSigned = static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)());
  if (!negative) {
    if (magnitude > maxSigned) return OFSN_ERR_RESOURCE_EXHAUSTED;
    *output = static_cast<std::int64_t>(magnitude);
    return OFSN_OK;
  }
  if (magnitude > maxSigned + 1ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *output = magnitude == maxSigned + 1ULL ? (std::numeric_limits<std::int64_t>::min)() : -static_cast<std::int64_t>(magnitude);
  return OFSN_OK;
}

ofsn_status_t parseStrictDecimalUInt64(std::string_view text, std::uint64_t* output) noexcept {
  if (!output || text.empty()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  std::size_t pos = 0;
  bool negative = false;
  if (text[pos] == '-') { negative = true; ++pos; }
  else if (text[pos] == '+') { ++pos; }
  const std::size_t dot = text.find('.', pos);
  const std::string_view intPart = dot == std::string_view::npos ? text.substr(pos) : text.substr(pos, dot - pos);
  if (!isAsciiDigits(intPart)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  if (dot != std::string_view::npos) {
    const std::string_view fracPart = text.substr(dot + 1);
    if (!isAsciiDigits(fracPart)) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    for (const char ch : fracPart) if (ch != '0') return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  std::uint64_t magnitude = 0;
  const auto parsed = std::from_chars(intPart.data(), intPart.data() + intPart.size(), magnitude, 10);
  if (parsed.ec == std::errc::result_out_of_range) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (parsed.ec != std::errc{} || parsed.ptr != intPart.data() + intPart.size()) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  if (negative && magnitude != 0) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *output = magnitude;
  return OFSN_OK;
}

// 统一将 Date 规范化为 YYYY-MM-DD（兼容 MariaDB dt_date / DATE 字符串）。
ofsn_status_t normalizeDateValue(std::string_view raw, std::string* output) {
  if (!output || raw.size() < 10) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  if (!isAsciiDigits(raw.substr(0, 4)) || raw[4] != '-' || !isAsciiDigits(raw.substr(5, 2))
      || raw[7] != '-' || !isAsciiDigits(raw.substr(8, 2))) {
    return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  if (raw.size() == 10) {
    *output = std::string(raw);
    return OFSN_OK;
  }
  if ((raw[10] != ' ' && raw[10] != 'T') || raw.size() < 19 || raw.substr(11, 8) != "00:00:00") {
    return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  std::size_t pos = 19;
  if (pos < raw.size() && raw[pos] == '.') {
    ++pos;
    const std::size_t fracStart = pos;
    while (pos < raw.size() && raw[pos] >= '0' && raw[pos] <= '9') {
      if (raw[pos] != '0') return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      ++pos;
    }
    if (pos == fracStart) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  if (pos < raw.size()) {
    const std::string_view tz = raw.substr(pos);
    if (tz != "Z" && tz != "+00:00") return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  *output = std::string(raw.substr(0, 10));
  return OFSN_OK;
}

// 统一将 UtcDateTime 规范化为 ISO-8601 UTC（如 YYYY-MM-DDTHH:MM:SSZ 或带微秒后缀且含 T 与 Z）。
ofsn_status_t normalizeUtcDateTimeValue(std::string_view raw, std::string* output) {
  if (!output || raw.size() < 19) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  if (!isAsciiDigits(raw.substr(0, 4)) || raw[4] != '-' || !isAsciiDigits(raw.substr(5, 2))
      || raw[7] != '-' || !isAsciiDigits(raw.substr(8, 2))
      || (raw[10] != ' ' && raw[10] != 'T')
      || !isAsciiDigits(raw.substr(11, 2)) || raw[13] != ':'
      || !isAsciiDigits(raw.substr(14, 2)) || raw[16] != ':'
      || !isAsciiDigits(raw.substr(17, 2))) {
    return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  std::string frac;
  std::size_t pos = 19;
  if (pos < raw.size() && raw[pos] == '.') {
    ++pos;
    const std::size_t fracStart = pos;
    while (pos < raw.size() && raw[pos] >= '0' && raw[pos] <= '9') ++pos;
    if (pos == fracStart || pos - fracStart > 6) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
    frac = "." + std::string(raw.substr(fracStart, pos - fracStart));
  }
  if (pos < raw.size()) {
    const std::string_view tz = raw.substr(pos);
    if (tz != "Z" && tz != "+00:00") return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
  }
  *output = std::string(raw.substr(0, 10)) + "T" + std::string(raw.substr(11, 8)) + frac + "Z";
  return OFSN_OK;
}

ofsn_status_t valueJson(DatabaseValueTag tag, const std::string* text, Json* output) {
  if (!output) return OFSN_ERR_NULL_PTR;
  Json boolVal, intVal, uintVal, floatVal, textVal, decVal, dateVal, dtVal;
  if (text) {
    switch (tag) {
      case DatabaseValueTag::Bool: boolVal = Json::boolean(*text != "0" && *text != "false"); break;
      case DatabaseValueTag::Int64: {
        std::int64_t parsed = 0;
        const auto st = parseStrictDecimalInt64(*text, &parsed);
        if (st != OFSN_OK) return st;
        intVal = Json::signedInteger(parsed);
        break;
      }
      case DatabaseValueTag::UInt64: {
        std::uint64_t parsed = 0;
        const auto st = parseStrictDecimalUInt64(*text, &parsed);
        if (st != OFSN_OK) return st;
        uintVal = Json::unsignedInteger(parsed);
        break;
      }
      case DatabaseValueTag::Float64: {
        char* end = nullptr;
        const double parsed = std::strtod(text->c_str(), &end);
        if (!end || end != text->c_str() + text->size() || !std::isfinite(parsed)) {
          return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        }
        floatVal = Json::number(parsed);
        break;
      }
      case DatabaseValueTag::DecimalText: decVal = Json::string(*text); break;
      case DatabaseValueTag::Date: {
        std::string normalized;
        const auto st = normalizeDateValue(*text, &normalized);
        if (st != OFSN_OK) return st;
        dateVal = Json::string(std::move(normalized));
        break;
      }
      case DatabaseValueTag::UtcDateTime: {
        std::string normalized;
        const auto st = normalizeUtcDateTimeValue(*text, &normalized);
        if (st != OFSN_OK) return st;
        dtVal = Json::string(std::move(normalized));
        break;
      }
      default: textVal = Json::string(*text); break;
    }
  }
  *output = Json::object({{"boolValue", std::move(boolVal)}, {"bytesValue", Json{}}, {"dateValue", std::move(dateVal)},
      {"decimalValue", std::move(decVal)}, {"float64Value", std::move(floatVal)}, {"int64Value", std::move(intVal)},
      {"tag", Json::signedInteger(static_cast<std::int64_t>(text ? tag : DatabaseValueTag::Null))},
      {"textValue", std::move(textVal)}, {"uint64Value", std::move(uintVal)}, {"utcDateTimeValue", std::move(dtVal)}});
  return OFSN_OK;
}

bool numericTag(DatabaseValueTag t) noexcept {
  return t == DatabaseValueTag::Int64 || t == DatabaseValueTag::UInt64 || t == DatabaseValueTag::Float64;
}
bool plainTag(DatabaseValueTag t) noexcept { return t != DatabaseValueTag::Bytes && t != DatabaseValueTag::Null; }

const char* compareToken(std::int64_t op) noexcept {
  switch (op) {
    case 1: return " = ";
    case 2: return " <> ";
    case 3: return " < ";
    case 4: return " <= ";
    case 5: return " > ";
    case 6: return " >= ";
    default: return nullptr;
  }
}

struct Metric final {
  std::string alias, expression;
  DatabaseValueTag tag = DatabaseValueTag::Int64;
  bool isSum = false;
};

constexpr std::size_t kMaxGroupBy = 8, kMaxMetrics = 16;

ofsn_status_t scratchRun(const std::function<ofsn_status_t(std::uint8_t*, std::uint64_t, std::uint64_t*)>& call) {
  std::vector<std::uint8_t> buffer(8192);
  for (int attempt = 0; attempt < 2; ++attempt) {
    std::uint64_t written = 0;
    const auto status = call(buffer.data(), buffer.size(), &written);
    if (status != OFSN_ERR_BUFFER_TOO_SMALL || written > (1U << 20)) return status;
    buffer.resize(static_cast<std::size_t>(written));
  }
  return OFSN_ERR_INTERNAL;
}

ofsn_status_t checkedInner(const ofsn_database_session_t& session, ofsn_status_t status) {
  if (status == OFSN_OK && session.invalid) return OFSN_ERR_INTERNAL;
  return status;
}

Json entityIdJson(const Json& record, const std::vector<std::string>& keys) {
  std::vector<std::pair<std::string, Json>> key;
  for (const auto& name : keys) if (const auto* v = member(record, name)) key.emplace_back(name, *v);
  return Json::object({{"key", Json::object(std::move(key))}});
}

// 公共：以 Execute 作用域授权并在同一事务内执行 body（body 返回受影响行数通过 count）。
template <typename Body>
ofsn_status_t runMutationBatch(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_repository_t* repository, runtime::DatabaseResourceCode code, const std::vector<std::string>& fieldIds,
    bool includeKeys, bool singleResult, const Json* sampleId, std::uint8_t* out, std::uint64_t cap, std::uint64_t* len,
    Body&& body) noexcept {
  return boundary([&]() -> ofsn_status_t {
    RepositorySnapshot snap;
    RepositoryLease lease(repository, &snap);
    RepoContext ctx;
    ctx.snapshot = snap;
    auto status = loadRepoContext(context, repository, &lease, &ctx);
    if (status != OFSN_OK) return status;
    runtime::DatabaseResourceRequest request;
    request.entityId = snap.entityId;
    request.scope = runtime::DatabaseScope::Execute;
    request.resourceCode = code;
    for (const auto& id : fieldIds) request.fields.emplace_back(id);
    if (includeKeys) for (const auto& key : ctx.entity->primaryKey) request.keyFields.emplace_back(key);
    return core_internal::withDatabaseSessionRequest(startedAt, context, snap.sessionHandle, ctx.auth, request,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion) return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          auto inner = requireUsable(session, true);
          if (inner != OFSN_OK) return inner;
          inner = validateSessionSchemaVersion(session, deadline);
          if (inner != OFSN_OK) return inner;
          // 回执容量预检：DML 开始前确认最大回执可容纳。
          std::uint64_t need = 0;
          const std::uint64_t maxRows = static_cast<std::uint64_t>(session.limits.maxAffectedRows);
          const Json sample = singleResult
              ? Json::object({{"affectedRows", u64(1)}, {"commitState", Json::signedInteger(kCommitCommitted)},
                    {"id", sampleId ? *sampleId : Json{}}, {"outcome", Json::signedInteger(kOutcomeCompleted)}})
              : Json::object({{"affectedRows", u64(maxRows)}, {"commitState", Json::signedInteger(kCommitCommitted)},
                    {"outcome", Json::signedInteger(kOutcomeCompleted)}});
          inner = encodeResult(sample, singleResult ? generatedCanonicalEncodeEntityMutationResult
              : generatedCanonicalEncodeBatchMutationResult, session.limits, nullptr, 0, &need, &deadline);
          if (inner != OFSN_OK) return inner;
          if (cap < need) { *len = need; return OFSN_ERR_BUFFER_TOO_SMALL; }
          bool owned = false;
          inner = beginOwnedTransaction(session, deadline, &owned);
          if (inner != OFSN_OK) return inner;
          std::uint64_t affected = 0;
          Json resultId;
          auto result = body(session, deadline, target, &affected, &resultId);
          result = finishOwnedTransaction(session, deadline, owned, result);
          if (result != OFSN_OK) return result;
          const auto commitState = Json::signedInteger(owned ? kCommitCommitted : kCommitUncommitted);
          const Json payload = singleResult
              ? Json::object({{"affectedRows", u64(affected)}, {"commitState", commitState}, {"id", resultId},
                    {"outcome", Json::signedInteger(kOutcomeCompleted)}})
              : Json::object({{"affectedRows", u64(affected)}, {"commitState", commitState},
                    {"outcome", Json::signedInteger(kOutcomeCompleted)}});
          return encodeResult(payload, singleResult ? generatedCanonicalEncodeEntityMutationResult
              : generatedCanonicalEncodeBatchMutationResult, session.limits, out, cap, len, &deadline);
        }, repository);
  });
}

}  // namespace

ofsn_status_t insertMany(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_repository_t* repository, const Json& records, std::uint64_t wire, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (wire > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (records.kind != Json::Kind::array || records.elements.empty() || records.elements.size() > 1000) return OFSN_ERR_INVALID_ARG;
  std::vector<std::string> keys;
  for (const auto& member0 : records.elements.front().members) keys.push_back(member0.first);
  for (const auto& record : records.elements) {
    if (record.kind != Json::Kind::object || record.members.empty() || record.members.size() != keys.size()) return OFSN_ERR_INVALID_ARG;
    for (std::size_t i = 0; i < keys.size(); ++i) if (record.members[i].first != keys[i]) return OFSN_ERR_INVALID_ARG;
  }
  return runMutationBatch(startedAt, context, repository, runtime::DatabaseResourceCode::Fields, keys, true, false, nullptr, out, cap, len,
      [&](ofsn_database_session_t& session, const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
          std::uint64_t* affected, Json*) -> ofsn_status_t {
        if (records.elements.size() > static_cast<std::size_t>(session.limits.maxAffectedRows)) return OFSN_ERR_RESOURCE_EXHAUSTED;
        for (const auto& record : records.elements) {
          const auto status = checkedInner(session, scratchRun([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return runRepositoryInsertSql(session, deadline, target, record, b, c, l);
          }));
          if (status != OFSN_OK) return status;
          ++*affected;
        }
        return OFSN_OK;
      });
}

ofsn_status_t updateManyById(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_repository_t* repository, const Json& items, std::uint64_t wire, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (wire > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (items.kind != Json::Kind::array || items.elements.empty() || items.elements.size() > 1000) return OFSN_ERR_INVALID_ARG;
  std::set<std::string> unionFields;
  for (const auto& item : items.elements) {
    const auto* patch = member(item, "patch");
    if (item.kind != Json::Kind::object || !member(item, "id") || !patch || patch->kind != Json::Kind::object || patch->members.empty())
      return OFSN_ERR_INVALID_ARG;
    for (const auto& field : patch->members) unionFields.insert(field.first);
  }
  const std::vector<std::string> fields(unionFields.begin(), unionFields.end());
  return runMutationBatch(startedAt, context, repository, runtime::DatabaseResourceCode::Fields, fields, true, false, nullptr, out, cap, len,
      [&](ofsn_database_session_t& session, const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
          std::uint64_t* affected, Json*) -> ofsn_status_t {
        if (items.elements.size() > static_cast<std::size_t>(session.limits.maxAffectedRows)) return OFSN_ERR_RESOURCE_EXHAUSTED;
        for (const auto& item : items.elements) {
          const auto& id = *member(item, "id");
          const auto& patch = *member(item, "patch");
          const auto status = checkedInner(session, scratchRun([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return runRepositoryUpdateSql(session, deadline, target, id, patch, b, c, l);
          }));
          if (status != OFSN_OK) return status;
          ++*affected;
        }
        return OFSN_OK;
      });
}

ofsn_status_t removeManyById(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_repository_t* repository, const Json& ids, std::uint64_t wire, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (wire > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (ids.kind != Json::Kind::array || ids.elements.empty() || ids.elements.size() > 1000) return OFSN_ERR_INVALID_ARG;
  return runMutationBatch(startedAt, context, repository, runtime::DatabaseResourceCode::Entity, {}, true, false, nullptr, out, cap, len,
      [&](ofsn_database_session_t& session, const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
          std::uint64_t* affected, Json*) -> ofsn_status_t {
        if (ids.elements.size() > static_cast<std::size_t>(session.limits.maxAffectedRows)) return OFSN_ERR_RESOURCE_EXHAUSTED;
        for (const auto& id : ids.elements) {
          const auto status = checkedInner(session, scratchRun([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return runRepositoryRemoveSql(session, deadline, target, id, b, c, l);
          }));
          if (status != OFSN_OK) return status;
          ++*affected;
        }
        return OFSN_OK;
      });
}

ofsn_status_t upsert(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_repository_t* repository, const Json& request, std::uint64_t wire, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (wire > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  const auto* record = member(request, "record");
  const auto* conflict = member(request, "conflictColumns");
  const auto* updateColumns = member(request, "updateColumns");
  if (!record || record->kind != Json::Kind::object || record->members.empty() || !conflict || conflict->kind != Json::Kind::array
      || conflict->elements.empty()) return OFSN_ERR_INVALID_ARG;
  std::vector<std::string> fields, conflictNames;
  for (const auto& m : record->members) fields.push_back(m.first);
  for (const auto& c : conflict->elements) {
    if (c.kind != Json::Kind::string) return OFSN_ERR_INVALID_ARG;
    conflictNames.push_back(c.stringValue);
  }
  std::vector<std::string> updateNames;
  if (!isNull(updateColumns)) {
    if (updateColumns->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
    for (const auto& c : updateColumns->elements) {
      if (c.kind != Json::Kind::string) return OFSN_ERR_INVALID_ARG;
      updateNames.push_back(c.stringValue);
    }
  }
  std::vector<std::string> sortedConflict = conflictNames;
  std::sort(sortedConflict.begin(), sortedConflict.end());
  const Json sampleId = entityIdJson(*record, conflictNames);
  return runMutationBatch(startedAt, context, repository, runtime::DatabaseResourceCode::Fields, fields, true, true, &sampleId, out, cap, len,
      [&](ofsn_database_session_t& session, const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
          std::uint64_t* affected, Json* resultId) -> ofsn_status_t {
        // conflictColumns 必须恰为实体登记主键，保证两种后端语义一致且无需额外读权限。
        std::vector<std::string> primary = target.entity->primaryKey;
        std::sort(primary.begin(), primary.end());
        if (primary != sortedConflict) return OFSN_ERR_INVALID_ARG;
        for (const auto& key : primary) if (!member(*record, key)) return OFSN_ERR_INVALID_ARG;
        std::vector<std::pair<std::string, Json>> patchMembers;
        for (const auto& m : record->members) {
          if (std::find(primary.begin(), primary.end(), m.first) != primary.end()) continue;
          if (!updateNames.empty() && std::find(updateNames.begin(), updateNames.end(), m.first) == updateNames.end()) continue;
          patchMembers.push_back(m);
        }
        for (const auto& name : updateNames)
          if (!member(*record, name) || std::find(primary.begin(), primary.end(), name) != primary.end()) return OFSN_ERR_INVALID_ARG;
        if (patchMembers.empty()) return OFSN_ERR_INVALID_ARG;
        const Json id = entityIdJson(*record, target.entity->primaryKey);
        const Json patch = Json::object(std::move(patchMembers));
        auto status = checkedInner(session, scratchRun([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return runRepositoryUpdateSql(session, deadline, target, id, patch, b, c, l);
        }));
        if (status == OFSN_DATABASE_ERR_NOT_FOUND) {
          status = checkedInner(session, scratchRun([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return runRepositoryInsertSql(session, deadline, target, *record, b, c, l);
          }));
        }
        if (status != OFSN_OK) return status;
        *affected = 1;
        *resultId = id;
        return OFSN_OK;
      });
}

ofsn_status_t aggregate(std::chrono::steady_clock::time_point startedAt, const ofsn_context_t* context,
    ofsn_database_repository_t* repository, const Json& request, std::uint64_t wire, std::uint8_t* out, std::uint64_t cap,
    std::uint64_t* len) noexcept {
  if (!outputOk(out, cap, len)) return OFSN_ERR_NULL_PTR;
  *len = 0;
  if (wire > 1048576ULL) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return boundary([&]() -> ofsn_status_t {
    RepositorySnapshot snap;
    RepositoryLease lease(repository, &snap);
    RepoContext ctx;
    ctx.snapshot = snap;
    auto status = loadRepoContext(context, repository, &lease, &ctx);
    if (status != OFSN_OK) return status;
    runtime::DatabaseResourceRequest authRequest;
    authRequest.entityId = snap.entityId;
    authRequest.scope = runtime::DatabaseScope::Query;
    authRequest.resourceCode = runtime::DatabaseResourceCode::Entity;
    for (const auto& f : ctx.entity->fields) authRequest.fields.emplace_back(f.id);
    for (const auto& k : ctx.entity->primaryKey) authRequest.keyFields.emplace_back(k);
    return core_internal::withDatabaseSessionRequest(startedAt, context, snap.sessionHandle, ctx.auth, authRequest,
        [&](ofsn_database_session_t& session, const Deadline& deadline,
            const runtime::DatabaseOperationTarget& target) -> ofsn_status_t {
          if (target.database.schemaVersion != session.schemaVersion || !target.entity || !target.table)
            return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
          const auto dialect = dialectOf(session);
          const auto physical = [&](const runtime::DatabaseField& f) -> std::string {
            const auto* column = runtime::databaseColumn(*target.table, f.columnId);
            return column ? quote(dialect, column->physicalName) : std::string();
          };
          // ---- groupBy ----
          std::vector<const runtime::DatabaseField*> groupFields;
          std::string selectList, groupSql;
          if (const auto* gb = member(request, "groupBy"); !isNull(gb)) {
            if (gb->kind != Json::Kind::array || gb->elements.size() > kMaxGroupBy) return OFSN_ERR_INVALID_ARG;
            for (const auto& g : gb->elements) {
              const auto* field = g.kind == Json::Kind::string ? runtime::databaseField(*target.entity, g.stringValue) : nullptr;
              if (!field || !plainTag(field->tag) || physical(*field).empty()
                  || std::find(groupFields.begin(), groupFields.end(), field) != groupFields.end()) return OFSN_ERR_INVALID_ARG;
              groupFields.push_back(field);
              selectList += (selectList.empty() ? "" : ", ") + physical(*field);
              groupSql += (groupSql.empty() ? " GROUP BY " : ", ") + physical(*field);
            }
          }
          // ---- metrics ----
          const auto* metricsNode = member(request, "metrics");
          if (!metricsNode || metricsNode->kind != Json::Kind::array || metricsNode->elements.empty()
              || metricsNode->elements.size() > kMaxMetrics) return OFSN_ERR_INVALID_ARG;
          std::vector<Metric> metrics;
          std::set<std::string> aliases;
          for (const auto& g : groupFields) aliases.insert(g->id);
          for (const auto& node : metricsNode->elements) {
            Metric m;
            std::int64_t op = 0;
            bool distinct = false;
            std::string fieldName;
            if (!readString(member(node, "alias"), &m.alias) || !validIdentifier(m.alias) || !aliases.insert(m.alias).second
                || !readInt(member(node, "op"), &op) || op < 1 || op > 5) return OFSN_ERR_INVALID_ARG;
            if (const auto* d = member(node, "distinct"); !isNull(d) && !readBool(d, &distinct)) return OFSN_ERR_INVALID_ARG;
            const runtime::DatabaseField* field = nullptr;
            if (const auto* f = member(node, "field"); !isNull(f)) {
              if (!readString(f, &fieldName)) return OFSN_ERR_INVALID_ARG;
              field = runtime::databaseField(*target.entity, fieldName);
              if (!field || physical(*field).empty()) return OFSN_ERR_INVALID_ARG;
            }
            const std::string column = field ? physical(*field) : std::string();
            const std::string inner = (distinct ? "DISTINCT " : "") + column;
            if (op == 1) {
              if (field && !plainTag(field->tag)) return OFSN_ERR_INVALID_ARG;
              m.expression = field ? "COUNT(" + inner + ")" : "COUNT(*)";
              if (!field && distinct) return OFSN_ERR_INVALID_ARG;
              m.tag = DatabaseValueTag::Int64;
            } else if (!field) {
              return OFSN_ERR_INVALID_ARG;
            } else if (op == 2 || op == 5) {
              if (!numericTag(field->tag)) return OFSN_ERR_INVALID_ARG;
              m.expression = std::string(op == 2 ? "SUM(" : "AVG(") + inner + ")";
              m.tag = op == 5 || field->tag == DatabaseValueTag::Float64 ? DatabaseValueTag::Float64 : field->tag;
              m.isSum = (op == 2);
            } else {
              if (!plainTag(field->tag) || distinct) return OFSN_ERR_INVALID_ARG;
              m.expression = std::string(op == 3 ? "MIN(" : "MAX(") + column + ")";
              m.tag = field->tag;
            }
            selectList += (selectList.empty() ? "" : ", ") + m.expression + " AS " + quote(dialect, "m" + std::to_string(metrics.size()));
            metrics.push_back(std::move(m));
          }
          // ---- WHERE（复用实体过滤编译器，含嵌套逻辑组） ----
          CompiledFilter compiled;
          const Json* filter = member(request, "filter");
          const Json emptyFilter = Json::object({{"conditions", Json::emptyArray()}, {"groups", Json{}}, {"logic", Json{}}, {"negate", Json{}}});
          auto inner = compileEntityFilter(dialect, target, isNull(filter) ? emptyFilter : *filter, session.limits, false, 0, &compiled);
          if (inner != OFSN_OK) return inner;
          std::vector<runtime::DatabaseValueDefinition> definitions = compiled.paramDefinitions;
          std::vector<std::string> bindingNames = compiled.bindingNames;
          std::vector<std::pair<std::string, Json>> bindingValues = compiled.paramValuesObject.members;
          // ---- HAVING：仅平铺条件，字段引用指标别名，值走命名参数 ----
          std::string havingSql;
          if (const auto* having = member(request, "having"); !isNull(having)) {
            const auto* conds = member(*having, "conditions");
            if (!conds || conds->kind != Json::Kind::array || conds->elements.empty() || conds->elements.size() > 16
                || (!isNull(member(*having, "groups")) && member(*having, "groups")->kind == Json::Kind::array
                    && !member(*having, "groups")->elements.empty())) return OFSN_ERR_INVALID_ARG;
            std::int64_t logic = 1;
            bool negate = false;
            if (!isNull(member(*having, "logic")) && !readInt(member(*having, "logic"), &logic)) return OFSN_ERR_INVALID_ARG;
            if (!isNull(member(*having, "negate")) && !readBool(member(*having, "negate"), &negate)) return OFSN_ERR_INVALID_ARG;
            if (logic != 1 && logic != 2) return OFSN_ERR_INVALID_ARG;
            std::string text;
            for (const auto& cond : conds->elements) {
              std::string alias;
              std::int64_t op = 0;
              if (!readString(member(cond, "field"), &alias) || !readInt(member(cond, "op"), &op)) return OFSN_ERR_INVALID_ARG;
              const auto found = std::find_if(metrics.begin(), metrics.end(), [&](const Metric& m) { return m.alias == alias; });
              if (found == metrics.end()) return OFSN_ERR_INVALID_ARG;
              std::string clause = found->expression;
              if (op == 9) clause += " IS NULL";
              else if (op == 10) clause += " IS NOT NULL";
              else {
                const auto* token = compareToken(op);
                const auto* value = member(cond, "value");
                std::int32_t tag = 0;
                if (!token || isNull(value) || !readValueTag(*value, &tag) || tag == 1 || !isNull(member(cond, "values"))) return OFSN_ERR_INVALID_ARG;
                const std::string name = "h" + std::to_string(bindingNames.size());
                definitions.push_back({name, static_cast<DatabaseValueTag>(tag), false, static_cast<std::uint64_t>(session.limits.maxValueBytes)});
                bindingNames.push_back(name);
                bindingValues.emplace_back(name, *value);
                clause += token + (":" + name);
              }
              text += (text.empty() ? "" : logic == 2 ? " OR " : " AND ") + clause;
            }
            havingSql = " HAVING " + (negate ? "NOT (" + text + ")" : text);
          }
          // ---- ORDER BY：分组字段或指标别名 ----
          std::string orderSql;
          if (const auto* order = member(request, "orderBy"); !isNull(order)) {
            if (order->kind != Json::Kind::array || order->elements.size() > 16) return OFSN_ERR_INVALID_ARG;
            for (const auto& clause : order->elements) {
              std::string name;
              std::int64_t direction = 0;
              if (!readString(member(clause, "field"), &name) || !readInt(member(clause, "direction"), &direction)
                  || (direction != 1 && direction != 2)) return OFSN_ERR_INVALID_ARG;
              std::string expr;
              const auto metric = std::find_if(metrics.begin(), metrics.end(), [&](const Metric& m) { return m.alias == name; });
              if (metric != metrics.end()) expr = quote(dialect, "m" + std::to_string(metric - metrics.begin()));
              else {
                const auto group = std::find_if(groupFields.begin(), groupFields.end(), [&](const auto* g) { return g->id == name; });
                if (group == groupFields.end()) return OFSN_ERR_INVALID_ARG;
                expr = physical(**group);
              }
              orderSql += (orderSql.empty() ? " ORDER BY " : ", ") + expr + (direction == 2 ? " DESC" : " ASC");
            }
          } else {
            for (const auto* g : groupFields) orderSql += (orderSql.empty() ? " ORDER BY " : ", ") + physical(*g);
          }
          std::uint64_t limit = static_cast<std::uint64_t>(session.limits.maxRows);
          if (const auto* l = member(request, "limit"); !isNull(l)) {
            std::uint64_t asked = 0;
            if (!readUInt(l, &asked) || asked == 0 || asked > limit) return OFSN_ERR_INVALID_ARG;
            limit = asked;
          }
          const std::string sql = "SELECT " + selectList + " FROM " + quote(dialect, target.table->physicalName) + compiled.whereClause
              + groupSql + havingSql + orderSql + " LIMIT " + std::to_string(limit);
          RepositoryParameterBindings bindings;
          inner = bindings.initialize(definitions, Json::object(std::move(bindingValues)), session.limits, bindingNames);
          if (inner != OFSN_OK) return inner;
          ReadPoolLease readLease(session, deadline);
          if (readLease.status() != OFSN_OK) return readLease.status();
          auto& readConn = readLease.connection();
          if (dialect == SqlDialect::MariaDb) {
            std::vector<const runtime::DatabaseField*> keys;
            for (const auto& id : target.entity->primaryKey) keys.push_back(runtime::databaseField(*target.entity, id));
            inner = verifyMariaDbPhysicalSchema(session, readConn, deadline, target, keys, false, false);
            if (inner != OFSN_OK) return inner;
          }
          inner = requireUsable(session, false);
          if (inner != OFSN_OK) return inner;
          std::vector<Json> rows;
          std::uint64_t approxBytes = 16;
          ofsn_status_t rowStatus = OFSN_OK;
          const RowCallback onRow = [&](const soci::row& row) {
            std::vector<std::pair<std::string, Json>> fieldsOut;
            std::size_t column = 0;
            const auto emit = [&](const std::string& name, DatabaseValueTag tag, bool isSum) {
              if (rowStatus != OFSN_OK) { ++column; return; }
              const bool isDoubleCell = row.get_indicator(column) != soci::i_null
                  && row.get_properties(column).get_data_type() == soci::dt_double;
              std::string cell;
              const bool present = rowCell(row, column++, &cell);
              if (present && isSum && (tag == DatabaseValueTag::Int64 || tag == DatabaseValueTag::UInt64) && isDoubleCell) {
                rowStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
                return;
              }
              if (present && cell.size() > static_cast<std::size_t>(session.limits.maxValueBytes)) {
                rowStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
                return;
              }
              Json val;
              const auto valStatus = valueJson(tag, present ? &cell : nullptr, &val);
              if (valStatus != OFSN_OK) { rowStatus = valStatus; return; }
              approxBytes += 48 + cell.size();
              fieldsOut.emplace_back(name, std::move(val));
            };
            for (const auto* g : groupFields) emit(g->id, g->tag, false);
            for (const auto& m : metrics) emit(m.alias, m.tag, m.isSum);
            if (rowStatus != OFSN_OK) return false;
            if (approxBytes > static_cast<std::uint64_t>(session.limits.maxResultBytes)) {
              rowStatus = OFSN_ERR_RESOURCE_EXHAUSTED;
              return false;
            }
            rows.push_back(Json::object({{"fields", Json::object(std::move(fieldsOut))}}));
            return true;
          };
          inner = runGeneratedSqlOn(session, readConn, deadline, SqlRole::repositoryQuery, sql, &onRow, nullptr,
              &bindings, &target, &compiled.referencedFields);
          if (inner != OFSN_OK) return inner;
          if (rowStatus != OFSN_OK) return rowStatus;
          return encodeResult(Json::object({{"rows", Json::array(std::move(rows))}}), generatedCanonicalEncodeAggregateResult,
              session.limits, out, cap, len, &deadline);
        }, repository);
  });
}

}  // namespace ofsl::database
