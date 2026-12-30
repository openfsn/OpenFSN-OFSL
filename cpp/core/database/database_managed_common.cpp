// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
// 受管扩展共用辅助实现：Json 读取、标识符/字面量校验与受控 SQL 执行。
#include "database_managed_common.hpp"

#include "database_mariadb_native.hpp"
#include "database_repository_mutation_internal.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <soci/row-exchange.h>
#include <soci/statement.h>
#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
#include <soci/mysql/soci-mysql.h>
#endif

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace ofsl::database::managed_ext {
namespace {

bool safeTextChar(unsigned char c) noexcept { return c >= 0x20 && c != 0x7f && c != '\\'; }

}  // namespace

const Json* member(const Json& object, std::string_view name) noexcept {
  return repository_mutation_internal::findMember(object, name);
}

bool isNull(const Json* value) noexcept { return !value || value->kind == Json::Kind::null_value; }

bool readString(const Json* value, std::string* output) {
  if (!value || value->kind != Json::Kind::string || !output) return false;
  *output = value->stringValue;
  return true;
}

bool readInt(const Json* value, std::int64_t* output) noexcept {
  if (!value || !output) return false;
  if (value->kind == Json::Kind::signed_integer) { *output = value->signedValue; return true; }
  if (value->kind == Json::Kind::unsigned_integer && value->unsignedValue <= static_cast<std::uint64_t>(INT64_MAX)) {
    *output = static_cast<std::int64_t>(value->unsignedValue);
    return true;
  }
  return false;
}

bool readUInt(const Json* value, std::uint64_t* output) noexcept {
  if (!value || !output) return false;
  if (value->kind == Json::Kind::unsigned_integer) { *output = value->unsignedValue; return true; }
  if (value->kind == Json::Kind::signed_integer && value->signedValue >= 0) {
    *output = static_cast<std::uint64_t>(value->signedValue);
    return true;
  }
  return false;
}

bool readBool(const Json* value, bool* output) noexcept {
  if (!value || value->kind != Json::Kind::boolean || !output) return false;
  *output = value->booleanValue;
  return true;
}

Json u64(std::uint64_t value) { return Json::unsignedInteger(value); }

bool validIdentifier(std::string_view name) noexcept {
  if (name.empty() || name.size() > 64) return false;
  const auto head = static_cast<unsigned char>(name.front());
  if (!((head >= 'A' && head <= 'Z') || (head >= 'a' && head <= 'z') || head == '_')) return false;
  for (const char raw : name) {
    const auto c = static_cast<unsigned char>(raw);
    if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return false;
  }
  auto lower = std::string(name);
  std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) {
    return (c >= 'A' && c <= 'Z') ? static_cast<char>(c - 'A' + 'a') : static_cast<char>(c);
  });
  return lower.rfind("sqlite_", 0) != 0 && lower.rfind("_ofsl_", 0) != 0;
}

bool validLowerIdentifier(std::string_view name) noexcept {
  if (name.empty() || name.size() > 64) return false;
  const auto head = static_cast<unsigned char>(name.front());
  if (!((head >= 'a' && head <= 'z') || head == '_')) return false;
  for (const char raw : name) {
    const auto c = static_cast<unsigned char>(raw);
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return false;
  }
  return name.rfind("sqlite_", 0) != 0 && name.rfind("_ofsl_", 0) != 0;
}

SqlDialect dialectOf(const ofsn_database_session_t& session) noexcept {
  return session.backend == runtime::DatabaseBackendKind::MariaDb ? SqlDialect::MariaDb : SqlDialect::Sqlite;
}

std::string quote(SqlDialect dialect, std::string_view identifier) { return quoteDialectIdentifier(dialect, identifier); }

bool readValueTag(const Json& value, std::int32_t* tag) noexcept {
  std::int64_t raw = 0;
  if (!readInt(member(value, "tag"), &raw) || raw < 1 || raw > 10 || !tag) return false;
  *tag = static_cast<std::int32_t>(raw);
  return true;
}

ofsn_status_t renderLiteral(const Json& value, std::string* output) {
  if (!output || value.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
  std::int32_t tag = 0;
  if (!readValueTag(value, &tag)) return OFSN_ERR_INVALID_ARG;
  using Tag = runtime::DatabaseValueTag;
  switch (static_cast<Tag>(tag)) {
    case Tag::Null: *output = "NULL"; return OFSN_OK;
    case Tag::Bool: {
      bool flag = false;
      if (!readBool(member(value, "boolValue"), &flag)) return OFSN_ERR_INVALID_ARG;
      *output = flag ? "1" : "0";
      return OFSN_OK;
    }
    case Tag::Int64: {
      std::int64_t number = 0;
      if (!readInt(member(value, "int64Value"), &number)) return OFSN_ERR_INVALID_ARG;
      *output = std::to_string(number);
      return OFSN_OK;
    }
    case Tag::UInt64: {
      std::uint64_t number = 0;
      if (!readUInt(member(value, "uint64Value"), &number)) return OFSN_ERR_INVALID_ARG;
      *output = std::to_string(number);
      return OFSN_OK;
    }
    case Tag::Float64: {
      const auto* node = member(value, "float64Value");
      if (!node || node->kind != Json::Kind::number || !std::isfinite(node->numberValue)) return OFSN_ERR_INVALID_ARG;
      char buffer[40];
      std::snprintf(buffer, sizeof buffer, "%.17g", node->numberValue);
      *output = buffer;
      if (output->find_first_of(".eE") == std::string::npos) *output += ".0";
      return OFSN_OK;
    }
    case Tag::Bytes: {
      const auto* node = member(value, "bytesValue");
      if (!node || node->kind != Json::Kind::bytes || node->bytesValue.size() > 65536) return OFSN_ERR_INVALID_ARG;
      static const char hex[] = "0123456789abcdef";
      std::string text = "X'";
      for (const auto byte : node->bytesValue) {
        text.push_back(hex[(static_cast<unsigned char>(byte) >> 4) & 0xf]);
        text.push_back(hex[static_cast<unsigned char>(byte) & 0xf]);
      }
      text.push_back('\'');
      *output = std::move(text);
      return OFSN_OK;
    }
    default: break;
  }
  const char* key = static_cast<Tag>(tag) == Tag::Text ? "textValue"
      : static_cast<Tag>(tag) == Tag::DecimalText ? "decimalValue"
      : static_cast<Tag>(tag) == Tag::Date ? "dateValue" : "utcDateTimeValue";
  const auto* node = member(value, key);
  if (!node || node->kind != Json::Kind::string || node->stringValue.size() > 65536) return OFSN_ERR_INVALID_ARG;
  const auto& text = node->stringValue;
  if (!runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(text.data()), text.size())) return OFSN_ERR_INVALID_ARG;
  if (static_cast<Tag>(tag) == Tag::DecimalText && !repositoryIsValidDecimalText(text)) return OFSN_ERR_INVALID_ARG;
  std::string quoted = "'";
  for (const char raw : text) {
    const auto c = static_cast<unsigned char>(raw);
    if (c < 0x80 && !safeTextChar(c)) return OFSN_ERR_INVALID_ARG;
    if (raw == '\'') quoted.push_back('\'');
    quoted.push_back(raw);
  }
  quoted.push_back('\'');
  *output = std::move(quoted);
  return OFSN_OK;
}

ofsn_status_t requireUsable(const ofsn_database_session_t& session, bool needWritable) noexcept {
  if (!session.connection || session.invalid || session.disposed || session.disposing) return OFSN_ERR_NOT_INITIALIZED;
  if (needWritable && !session.writable) return OFSN_ERR_PERMISSION_DENIED;
  return OFSN_OK;
}

bool rowCell(const soci::row& row, std::size_t index, std::string* output) {
  if (!output || row.get_indicator(index) == soci::i_null) return false;
  switch (row.get_properties(index).get_data_type()) {
    case soci::dt_string: *output = row.get<std::string>(index); break;
    case soci::dt_double: {
      char buffer[40];
      std::snprintf(buffer, sizeof buffer, "%.17g", row.get<double>(index));
      *output = buffer;
      break;
    }
    case soci::dt_integer: *output = std::to_string(row.get<int>(index)); break;
    case soci::dt_long_long: *output = std::to_string(row.get<long long>(index)); break;
    case soci::dt_unsigned_long_long: *output = std::to_string(row.get<unsigned long long>(index)); break;
    case soci::dt_date: {
      const auto stamp = row.get<std::tm>(index);
      char buffer[32];
      std::snprintf(buffer, sizeof buffer, "%04d-%02d-%02dT%02d:%02d:%02dZ", stamp.tm_year + 1900, stamp.tm_mon + 1,
          stamp.tm_mday, stamp.tm_hour, stamp.tm_min, stamp.tm_sec);
      *output = buffer;
      break;
    }
    default: *output = row.get<std::string>(index); break;
  }
  return true;
}

ofsn_status_t runGeneratedSqlOn(ofsn_database_session_t& session, soci::session& connection,
    const Deadline& deadline, SqlRole role, const std::string& sql, const RowCallback* onRow, long long* affected,
    const RepositoryParameterBindings* bindings,
    const runtime::DatabaseOperationTarget* target,
    const std::vector<const runtime::DatabaseField*>* filterFields) noexcept {
  return boundary([&]() -> ofsn_status_t {
    auto status = requireUsable(session, false);
    if (status != OFSN_OK) return status;
    if (sql.empty() || sql.size() > static_cast<std::size_t>(session.limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
    const bool sqlite = session.backend == runtime::DatabaseBackendKind::Sqlite;
    NativeBusyDeadline busy(session, deadline);
    if (sqlite && !busy.ready()) return OFSN_ERR_NOT_INITIALIZED;
    ActiveDeadline active(session, deadline);
    Authorizer authorizer(session, sqlite ? role : SqlRole::internal, target);
    authorizer.policy().filterFields = filterFields;
    try {
      soci::statement statement(connection);
      statement.alloc();
      statement.prepare(sql);
      if (bindings) bindings->exchange(statement, connection);
      soci::row row;
      if (onRow) statement.exchange(soci::into(row));
      statement.define_and_bind();
      busy.reset();
      statement.execute(onRow ? false : true);
      if (affected) *affected = onRow ? 0 : static_cast<long long>(statement.get_affected_rows());
      if (onRow) {
        while (statement.fetch()) {
          if (deadlineExpired(deadline)) return OFSN_ERR_TIMEOUT;
          if (!(*onRow)(row)) break;
        }
      }
      if (sqlite && (authorizer.policy().denied || authorizer.policy().callbackFailure != OFSN_OK))
        return repository_mutation_internal::sqlStatus(authorizer.policy(), busy, deadline);
      return busy.timedOut() || deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_OK;
    } catch (const soci::sqlite3_soci_error& error) {
      if (std::string_view(error.what()).find("integer overflow") != std::string_view::npos) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      return repository_mutation_internal::sqlStatus(error.result(), authorizer.policy(), busy, deadline);
#if defined(OFSL_DATABASE_ENABLE_MARIADB) && !defined(__EMSCRIPTEN__)
    } catch (const soci::mysql_soci_error& error) {
      return mapMariaDbErrno(error.err_num_, deadline);
#endif
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return sqlite ? repository_mutation_internal::sqlStatus(authorizer.policy(), busy, deadline) : OFSN_ERR_INTERNAL;
    }
  });
}

ofsn_status_t runGeneratedSql(ofsn_database_session_t& session, const Deadline& deadline, SqlRole role,
    const std::string& sql, const RowCallback* onRow, long long* affected,
    const RepositoryParameterBindings* bindings,
    const runtime::DatabaseOperationTarget* target,
    const std::vector<const runtime::DatabaseField*>* filterFields) noexcept {
  if (!session.connection) return OFSN_ERR_NOT_INITIALIZED;
  return runGeneratedSqlOn(session, *session.connection, deadline, role, sql, onRow, affected,
      bindings, target, filterFields);
}

ofsn_status_t beginOwnedTransaction(ofsn_database_session_t& session, const Deadline& deadline, bool* owned) noexcept {
  if (!owned) return OFSN_ERR_NULL_PTR;
  *owned = false;
  if (session.transaction) return OFSN_OK;
  const auto status = runSessionTransaction(session, deadline, "begin");
  if (status != OFSN_OK) return status;
  if (session.invalid || !session.transaction) return deadlineExpired(deadline) ? OFSN_ERR_TIMEOUT : OFSN_ERR_INTERNAL;
  *owned = true;
  return OFSN_OK;
}

ofsn_status_t finishOwnedTransaction(ofsn_database_session_t& session, const Deadline& deadline, bool owned,
    ofsn_status_t result) noexcept {
  if (!owned) return result;
  if (result != OFSN_OK) {
    if (session.transaction && !session.invalid) (void)runSessionTransaction(session, deadline, "rollback");
    else session.invalid = true;
    return result;
  }
  const auto commit = runSessionTransaction(session, deadline, "commit");
  if (commit != OFSN_OK) {
    if (session.transaction && !session.invalid) (void)runSessionTransaction(session, deadline, "rollback");
    else session.invalid = true;
    return commit;
  }
  return session.invalid ? OFSN_ERR_INTERNAL : OFSN_OK;
}

}  // namespace ofsl::database::managed_ext
