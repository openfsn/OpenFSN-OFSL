// @aiep ofsl-plan-0007-database-sqlite-mysql-unified-api#feature/db-query
// 结构化实体过滤条件、排序分页与命名只读查询 SQL 校验，供 SQLite 与 MariaDB 双后端共享。
#include "database_filter_sql.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <array>
#include <cctype>
#include <limits>
#include <set>
#include <stdexcept>
#include <utility>

namespace ofsl::database {
namespace {

constexpr std::int64_t kFilterOpEq = 1;
constexpr std::int64_t kFilterOpNe = 2;
constexpr std::int64_t kFilterOpLt = 3;
constexpr std::int64_t kFilterOpLte = 4;
constexpr std::int64_t kFilterOpGt = 5;
constexpr std::int64_t kFilterOpGte = 6;
constexpr std::int64_t kFilterOpIn = 7;
constexpr std::int64_t kFilterOpLike = 8;
constexpr std::int64_t kFilterOpIsNull = 9;
constexpr std::int64_t kFilterOpIsNotNull = 10;

constexpr std::int64_t kSortAsc = 1;
constexpr std::int64_t kSortDesc = 2;
constexpr std::size_t kMaxFilterConditions = 64;
constexpr std::size_t kMaxOrderByClauses = 16;

bool validAsciiIdentifier(std::string_view value) noexcept {
  if (value.empty() || value.size() > OFSN_LIMIT_SQL_IDENT_MAX_LEN_HARD_MAX) return false;
  for (std::size_t i = 0; i < value.size(); ++i) {
    const auto c = static_cast<unsigned char>(value[i]);
    const bool alpha = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
    const bool digit = c >= '0' && c <= '9';
    if (!(alpha || (i && digit))) return false;
  }
  return true;
}

bool supportedQueryTag(runtime::DatabaseValueTag tag) noexcept {
  return tag == runtime::DatabaseValueTag::Bool || tag == runtime::DatabaseValueTag::Int64
      || tag == runtime::DatabaseValueTag::UInt64 || tag == runtime::DatabaseValueTag::Float64
      || repositoryIsTextTag(tag) || tag == runtime::DatabaseValueTag::Bytes;
}

std::string upperAscii(std::string_view input) {
  std::string out(input);
  for (char& ch : out) {
    const auto c = static_cast<unsigned char>(ch);
    if (c >= 'a' && c <= 'z') ch = static_cast<char>(c - 'a' + 'A');
  }
  return out;
}

bool isWordStart(unsigned char c) noexcept {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
}

bool isWordChar(unsigned char c) noexcept {
  return isWordStart(c) || (c >= '0' && c <= '9');
}

const char* comparisonSqlOp(std::int64_t op) noexcept {
  switch (op) {
    case kFilterOpEq: return " = ";
    case kFilterOpNe: return " <> ";
    case kFilterOpLt: return " < ";
    case kFilterOpLte: return " <= ";
    case kFilterOpGt: return " > ";
    case kFilterOpGte: return " >= ";
    case kFilterOpLike: return " LIKE ";
    default: return nullptr;
  }
}

void pushUniqueField(std::vector<const runtime::DatabaseField*>& list,
    const runtime::DatabaseField* field) {
  if (std::find(list.begin(), list.end(), field) == list.end()) list.push_back(field);
}

bool isValueNonNullTyped(const Json& dbValue) noexcept {
  if (dbValue.kind != Json::Kind::object) return false;
  const auto* tagMember = repositoryFindMember(dbValue, "tag");
  if (!tagMember) return false;
  std::int64_t tagValue = 0;
  if (!repositoryReadSignedInteger(*tagMember, &tagValue)) return false;
  return tagValue != static_cast<std::int64_t>(runtime::DatabaseValueTag::Null);
}

// 将 LIKE 模式（以 '\' 为转义符）安全转译为精确区分大小写的 SQLite GLOB 模式；
// 末尾悬空 '\' 一律视为无效模式并拒绝。
bool translateLikeToGlob(std::string_view pattern, std::string* glob) {
  if (!glob) return false;
  glob->clear();
  glob->reserve(pattern.size());
  for (std::size_t i = 0; i < pattern.size(); ++i) {
    const char ch = pattern[i];
    if (ch == '\\') {
      if (i + 1 >= pattern.size()) return false;
      const char next = pattern[++i];
      if (next == '*') glob->append("[*]");
      else if (next == '?') glob->append("[?]");
      else if (next == '[') glob->append("[[]");
      else glob->push_back(next);
    } else if (ch == '%') {
      glob->push_back('*');
    } else if (ch == '_') {
      glob->push_back('?');
    } else if (ch == '*') {
      glob->append("[*]");
    } else if (ch == '?') {
      glob->append("[?]");
    } else if (ch == '[') {
      glob->append("[[]");
    } else {
      glob->push_back(ch);
    }
  }
  return true;
}

template <std::size_t N>
bool containsToken(const std::array<std::string_view, N>& list, std::string_view token) noexcept {
  return std::find(list.begin(), list.end(), token) != list.end();
}

}  // namespace

std::string quoteDialectIdentifier(SqlDialect dialect, std::string_view physicalName) {
  if (!validAsciiIdentifier(physicalName)) {
    throw std::invalid_argument("invalid trusted SQL identifier");
  }
  if (dialect == SqlDialect::MariaDb) {
    return std::string("`") + std::string(physicalName) + "`";
  }
  return std::string("\"") + std::string(physicalName) + "\"";
}

ofsn_status_t compileEntityFilter(SqlDialect dialect, const runtime::DatabaseOperationTarget& target,
    const Json& filterJson, const Limits& limits, bool requireNonEmpty,
    std::size_t reservedParameterCount, CompiledFilter* output) noexcept {
  if (!output) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (!target.entity || !target.table || !validAsciiIdentifier(target.table->physicalName)) {
      return OFSN_ERR_INVALID_ARG;
    }
    if (filterJson.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
    const auto* conditions = repositoryFindMember(filterJson, "conditions");
    if (!conditions || conditions->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
    const auto* groups = repositoryFindMember(filterJson, "groups");
    if (groups && groups->kind != Json::Kind::null_value && groups->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
    const bool hasGroups = groups && groups->kind == Json::Kind::array && !groups->elements.empty();
    if (conditions->elements.size() > kMaxFilterConditions) return OFSN_ERR_RESOURCE_EXHAUSTED;
    if (requireNonEmpty && conditions->elements.empty() && !hasGroups) return OFSN_ERR_INVALID_ARG;

    CompiledFilter compiled;
    std::vector<std::pair<std::string, Json>> paramMembers;
    std::size_t paramIndex = 0, conditionCount = 0;
    const auto maxParams = static_cast<std::size_t>(limits.maxParameters);
    if (reservedParameterCount > maxParams) return OFSN_ERR_RESOURCE_EXHAUSTED;

    // 单个叶子条件 → SQL 片段；字段与列均来自 Runtime 已验证的 catalog，值只通过命名参数绑定。
    const auto compileCondition = [&](const Json& cond, std::string* clause) -> ofsn_status_t {
      if (++conditionCount > kMaxFilterConditions) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (cond.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
      const auto* fieldNode = repositoryFindMember(cond, "field");
      const auto* opNode = repositoryFindMember(cond, "op");
      const auto* valueNode = repositoryFindMember(cond, "value");
      const auto* valuesNode = repositoryFindMember(cond, "values");
      if (!fieldNode || fieldNode->kind != Json::Kind::string || fieldNode->stringValue.empty()
          || !opNode || !valueNode || !valuesNode) {
        return OFSN_ERR_INVALID_ARG;
      }
      std::int64_t op = 0;
      if (!repositoryReadSignedInteger(*opNode, &op) || op < kFilterOpEq || op > kFilterOpIsNotNull) {
        return OFSN_ERR_INVALID_ARG;
      }
      const auto* field = runtime::databaseField(*target.entity, fieldNode->stringValue);
      if (!field || !supportedQueryTag(field->tag)) return OFSN_ERR_INVALID_ARG;
      const auto* column = runtime::databaseColumn(*target.table, field->columnId);
      if (!column || !validAsciiIdentifier(column->physicalName) || column->tag != field->tag) {
        return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
      }
      pushUniqueField(compiled.referencedFields, field);
      const std::string quotedCol = quoteDialectIdentifier(dialect, column->physicalName);
      const auto maxValBytes = (repositoryIsTextTag(field->tag) || field->tag == runtime::DatabaseValueTag::Bytes)
          ? static_cast<std::uint64_t>(limits.maxValueBytes) : 0ULL;

      if (op == kFilterOpIsNull || op == kFilterOpIsNotNull) {
        if (valueNode->kind != Json::Kind::null_value || valuesNode->kind != Json::Kind::null_value) {
          return OFSN_ERR_INVALID_ARG;
        }
        *clause = quotedCol + (op == kFilterOpIsNull ? " IS NULL" : " IS NOT NULL");
        return OFSN_OK;
      }
      if (op == kFilterOpIn) {
        if (valueNode->kind != Json::Kind::null_value || valuesNode->kind != Json::Kind::array
            || valuesNode->elements.empty()) {
          return OFSN_ERR_INVALID_ARG;
        }
        if (reservedParameterCount + paramIndex + valuesNode->elements.size() > maxParams) {
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
        *clause = quotedCol + " IN (";
        for (std::size_t j = 0; j < valuesNode->elements.size(); ++j) {
          if (!isValueNonNullTyped(valuesNode->elements[j])) return OFSN_ERR_INVALID_ARG;
          const std::string bindName = "f" + std::to_string(paramIndex++);
          if (j > 0) *clause += ",";
          *clause += ":" + bindName;
          compiled.paramDefinitions.push_back(
              runtime::DatabaseValueDefinition{bindName, field->tag, false, maxValBytes});
          compiled.bindingNames.push_back(bindName);
          paramMembers.emplace_back(bindName, valuesNode->elements[j]);
        }
        *clause += ")";
        return OFSN_OK;
      }
      // 标量比较（EQ/NE/LT/LTE/GT/GTE/LIKE）
      if (valuesNode->kind != Json::Kind::null_value || valueNode->kind != Json::Kind::object) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (!isValueNonNullTyped(*valueNode)) return OFSN_ERR_INVALID_ARG;
      if (op == kFilterOpLike && field->tag != runtime::DatabaseValueTag::Text) return OFSN_ERR_INVALID_ARG;
      if ((op == kFilterOpLt || op == kFilterOpLte || op == kFilterOpGt || op == kFilterOpGte)
          && (field->tag == runtime::DatabaseValueTag::Bytes || field->tag == runtime::DatabaseValueTag::Bool)) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (reservedParameterCount + paramIndex + 1 > maxParams) return OFSN_ERR_RESOURCE_EXHAUSTED;
      if (op == kFilterOpLike) {
        const auto* tagNode = repositoryFindMember(*valueNode, "tag");
        const auto* textNode = repositoryFindMember(*valueNode, "textValue");
        std::int64_t tagVal = 0;
        if (!tagNode || !repositoryReadSignedInteger(*tagNode, &tagVal)
            || tagVal != static_cast<std::int64_t>(runtime::DatabaseValueTag::Text)
            || !textNode || textNode->kind != Json::Kind::string) {
          return OFSN_ERR_INVALID_ARG;
        }
        if (textNode->stringValue.size() > maxValBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
        if (textNode->stringValue.size() > 256U) return OFSN_ERR_INVALID_ARG;
        if (dialect == SqlDialect::MariaDb) {
          std::size_t wildcardCount = 0;
          for (std::size_t idx = 0; idx < textNode->stringValue.size(); ++idx) {
            if (textNode->stringValue[idx] == '\\') {
              if (idx + 1 >= textNode->stringValue.size()) return OFSN_ERR_INVALID_ARG;
              ++idx;
              continue;
            }
            if (textNode->stringValue[idx] == '%' || textNode->stringValue[idx] == '_') {
              if (++wildcardCount > 8U) return OFSN_ERR_INVALID_ARG;
            }
          }
        }
        std::string globPattern;
        if (!translateLikeToGlob(textNode->stringValue, &globPattern)) return OFSN_ERR_INVALID_ARG;
        const std::string bindName = "f" + std::to_string(paramIndex++);
        if (dialect == SqlDialect::Sqlite) {
          if (globPattern.size() > maxValBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
          Json rewritten = *valueNode;
          for (auto& m : rewritten.members) {
            if (m.first == "textValue") { m.second = Json::string(std::move(globPattern)); break; }
          }
          *clause = quotedCol + " GLOB :" + bindName;
          paramMembers.emplace_back(bindName, std::move(rewritten));
        } else {
          *clause = quotedCol + " LIKE :" + bindName + " ESCAPE '\\\\'";
          paramMembers.emplace_back(bindName, *valueNode);
        }
        compiled.paramDefinitions.push_back(runtime::DatabaseValueDefinition{bindName, field->tag, false, maxValBytes});
        compiled.bindingNames.push_back(bindName);
        return OFSN_OK;
      }
      const char* sqlOp = comparisonSqlOp(op);
      if (!sqlOp) return OFSN_ERR_INVALID_ARG;
      const std::string bindName = "f" + std::to_string(paramIndex++);
      *clause = quotedCol + sqlOp + ":" + bindName;
      compiled.paramDefinitions.push_back(runtime::DatabaseValueDefinition{bindName, field->tag, false, maxValBytes});
      compiled.bindingNames.push_back(bindName);
      paramMembers.emplace_back(bindName, *valueNode);
      return OFSN_OK;
    };

    // logic: 缺省/null 为 AND；1=AND，2=OR。negate 仅接受布尔或 null。
    const auto readLogic = [](const Json* node, bool* orLogic) -> ofsn_status_t {
      *orLogic = false;
      if (!node || node->kind == Json::Kind::null_value) return OFSN_OK;
      std::int64_t value = 0;
      if (!repositoryReadSignedInteger(*node, &value) || (value != 1 && value != 2)) return OFSN_ERR_INVALID_ARG;
      *orLogic = value == 2;
      return OFSN_OK;
    };
    const auto readNegate = [](const Json* node, bool* negate) -> ofsn_status_t {
      *negate = false;
      if (!node || node->kind == Json::Kind::null_value) return OFSN_OK;
      if (node->kind != Json::Kind::boolean) return OFSN_ERR_INVALID_ARG;
      *negate = node->booleanValue;
      return OFSN_OK;
    };
    const auto joinParts = [](const std::vector<std::string>& parts, bool orLogic, bool negate, bool wrap) {
      std::string text;
      for (std::size_t i = 0; i < parts.size(); ++i) text += (i ? (orLogic ? " OR " : " AND ") : "") + parts[i];
      if (negate) return "NOT (" + text + ")";
      return wrap ? "(" + text + ")" : text;
    };
    // 子组：仅条件，逻辑/取反可独立指定。
    const auto compileSubGroup = [&](const Json& sub, std::string* clause) -> ofsn_status_t {
      if (sub.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
      const auto* subConditions = repositoryFindMember(sub, "conditions");
      if (!subConditions || subConditions->kind != Json::Kind::array || subConditions->elements.empty()) return OFSN_ERR_INVALID_ARG;
      bool orLogic = false, negate = false;
      auto status = readLogic(repositoryFindMember(sub, "logic"), &orLogic);
      if (status != OFSN_OK) return status;
      status = readNegate(repositoryFindMember(sub, "negate"), &negate);
      if (status != OFSN_OK) return status;
      std::vector<std::string> parts;
      for (const auto& cond : subConditions->elements) {
        std::string one;
        status = compileCondition(cond, &one);
        if (status != OFSN_OK) return status;
        parts.push_back(std::move(one));
      }
      *clause = joinParts(parts, orLogic, negate, true);
      return OFSN_OK;
    };
    const auto compileGroup = [&](const Json& group, std::string* clause) -> ofsn_status_t {
      if (group.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
      const auto* groupConditions = repositoryFindMember(group, "conditions");
      if (!groupConditions || groupConditions->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
      bool orLogic = false, negate = false;
      auto status = readLogic(repositoryFindMember(group, "logic"), &orLogic);
      if (status != OFSN_OK) return status;
      status = readNegate(repositoryFindMember(group, "negate"), &negate);
      if (status != OFSN_OK) return status;
      std::vector<std::string> parts;
      for (const auto& cond : groupConditions->elements) {
        std::string one;
        status = compileCondition(cond, &one);
        if (status != OFSN_OK) return status;
        parts.push_back(std::move(one));
      }
      const auto* subGroups = repositoryFindMember(group, "groups");
      if (subGroups && subGroups->kind != Json::Kind::null_value) {
        if (subGroups->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
        for (const auto& sub : subGroups->elements) {
          std::string one;
          status = compileSubGroup(sub, &one);
          if (status != OFSN_OK) return status;
          parts.push_back(std::move(one));
        }
      }
      if (parts.empty()) return OFSN_ERR_INVALID_ARG;
      *clause = joinParts(parts, orLogic, negate, true);
      return OFSN_OK;
    };

    bool topOr = false, topNegate = false;
    auto status = readLogic(repositoryFindMember(filterJson, "logic"), &topOr);
    if (status != OFSN_OK) return status;
    status = readNegate(repositoryFindMember(filterJson, "negate"), &topNegate);
    if (status != OFSN_OK) return status;
    std::vector<std::string> parts;
    for (const auto& cond : conditions->elements) {
      std::string one;
      status = compileCondition(cond, &one);
      if (status != OFSN_OK) return status;
      parts.push_back(std::move(one));
    }
    if (hasGroups) {
      for (const auto& group : groups->elements) {
        std::string one;
        status = compileGroup(group, &one);
        if (status != OFSN_OK) return status;
        parts.push_back(std::move(one));
      }
    }
    if (!parts.empty()) compiled.whereClause = " WHERE " + joinParts(parts, topOr, topNegate, false);
    compiled.paramValuesObject = Json::object(std::move(paramMembers));
    *output = std::move(compiled);
    return OFSN_OK;
  });
}

ofsn_status_t compileFindOptions(SqlDialect dialect, const runtime::DatabaseOperationTarget& target,
    const Json& optionsJson, const Limits& limits, bool singleRowMode,
    CompiledFindOptions* output) noexcept {
  if (!output) return OFSN_ERR_NULL_PTR;
  return boundary([&]() -> ofsn_status_t {
    if (!target.entity || !target.table || !validAsciiIdentifier(target.table->physicalName)) {
      return OFSN_ERR_INVALID_ARG;
    }
    CompiledFindOptions compiled;
    compiled.limit = singleRowMode ? 1U : static_cast<std::uint32_t>(limits.maxRows);

    if (optionsJson.kind == Json::Kind::null_value) {
      *output = std::move(compiled);
      return OFSN_OK;
    }
    if (optionsJson.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;

    const auto* orderByNode = repositoryFindMember(optionsJson, "orderBy");
    const auto* limitNode = repositoryFindMember(optionsJson, "limit");
    const auto* offsetNode = repositoryFindMember(optionsJson, "offset");
    if (!orderByNode || !limitNode || !offsetNode) return OFSN_ERR_INVALID_ARG;

    if (orderByNode->kind != Json::Kind::null_value) {
      if (orderByNode->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
      if (orderByNode->elements.size() > kMaxOrderByClauses) return OFSN_ERR_RESOURCE_EXHAUSTED;
      std::set<std::string> seenOrderFields;
      for (std::size_t i = 0; i < orderByNode->elements.size(); ++i) {
        const auto& clause = orderByNode->elements[i];
        if (clause.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
        const auto* fieldNode = repositoryFindMember(clause, "field");
        const auto* dirNode = repositoryFindMember(clause, "direction");
        if (!fieldNode || fieldNode->kind != Json::Kind::string || fieldNode->stringValue.empty()
            || !dirNode) return OFSN_ERR_INVALID_ARG;
        std::int64_t dir = 0;
        if (!repositoryReadSignedInteger(*dirNode, &dir) || (dir != kSortAsc && dir != kSortDesc)) {
          return OFSN_ERR_INVALID_ARG;
        }
        if (!seenOrderFields.insert(fieldNode->stringValue).second) return OFSN_ERR_INVALID_ARG;
        const auto* field = runtime::databaseField(*target.entity, fieldNode->stringValue);
        if (!field || !supportedQueryTag(field->tag)) return OFSN_ERR_INVALID_ARG;
        const auto* column = runtime::databaseColumn(*target.table, field->columnId);
        if (!column || !validAsciiIdentifier(column->physicalName) || column->tag != field->tag) {
          return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        }
        pushUniqueField(compiled.referencedFields, field);
        if (i == 0) compiled.orderByClause = " ORDER BY ";
        else compiled.orderByClause += ", ";
        compiled.orderByClause += quoteDialectIdentifier(dialect, column->physicalName)
            + (dir == kSortAsc ? " ASC" : " DESC");
      }
    }

    if (limitNode->kind != Json::Kind::null_value) {
      std::uint64_t parsedLimit = 0;
      if (!repositoryReadUnsignedInteger(*limitNode, &parsedLimit) || parsedLimit == 0) {
        return OFSN_ERR_INVALID_ARG;
      }
      if (parsedLimit > static_cast<std::uint64_t>(limits.maxRows)) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (singleRowMode && parsedLimit != 1) return OFSN_ERR_INVALID_ARG;
      compiled.limit = static_cast<std::uint32_t>(parsedLimit);
      compiled.hasExplicitLimit = true;
    }

    if (offsetNode->kind != Json::Kind::null_value) {
      std::uint64_t parsedOffset = 0;
      if (!repositoryReadUnsignedInteger(*offsetNode, &parsedOffset)) return OFSN_ERR_INVALID_ARG;
      // SQLite OFFSET 为有符号 64 位整数，限制上界保证双后端一致。
      if (parsedOffset > static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)())) {
        return OFSN_ERR_INVALID_ARG;
      }
      compiled.offset = parsedOffset;
      compiled.hasOffset = true;
    }

    const auto* projectionNode = repositoryFindMember(optionsJson, "projection");
    if (projectionNode && projectionNode->kind != Json::Kind::null_value) {
      if (projectionNode->kind != Json::Kind::array || projectionNode->elements.empty()
          || projectionNode->elements.size() > target.entity->fields.size()) {
        return OFSN_ERR_INVALID_ARG;
      }
      std::set<std::string> seenProjected;
      for (const auto& item : projectionNode->elements) {
        if (item.kind != Json::Kind::string || item.stringValue.empty()) return OFSN_ERR_INVALID_ARG;
        if (!seenProjected.insert(item.stringValue).second) return OFSN_ERR_INVALID_ARG;
        const auto* field = runtime::databaseField(*target.entity, item.stringValue);
        if (!field || !supportedQueryTag(field->tag)) return OFSN_ERR_INVALID_ARG;
        const auto* column = runtime::databaseColumn(*target.table, field->columnId);
        if (!column || !validAsciiIdentifier(column->physicalName) || column->tag != field->tag) {
          return OFSN_DATABASE_ERR_SCHEMA_MISMATCH;
        }
        pushUniqueField(compiled.referencedFields, field);
        compiled.projectionFields.push_back(field);
      }
    }

    *output = std::move(compiled);
    return OFSN_OK;
  });
}

ofsn_status_t validateReadOnlyStatementSql(std::string_view sql, const Limits& limits) noexcept {
  return boundary([&]() -> ofsn_status_t {
  if (sql.empty()) return OFSN_ERR_INVALID_ARG;
  if (sql.size() > static_cast<std::size_t>(limits.maxSqlBytes)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (sql.find('\0') != std::string_view::npos
      || !runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(sql.data()), sql.size())) {
    return OFSN_ERR_INVALID_ARG;
  }

  static constexpr std::array<std::string_view, 58> kForbiddenTokens = {
      "INTO", "OUTFILE", "DUMPFILE", "INSERT", "UPDATE", "DELETE", "REPLACE",
      "DROP", "ALTER", "CREATE", "TRUNCATE", "GRANT", "REVOKE", "LOCK", "UNLOCK",
      "CALL", "DO", "SET", "LOAD", "HANDLER", "PREPARE", "EXECUTE", "DEALLOCATE",
      "PRAGMA", "ATTACH", "DETACH", "VACUUM", "REINDEX", "BEGIN", "COMMIT",
      "ROLLBACK", "SAVEPOINT", "RELEASE", "SHARE",
      "GLOB", "REGEXP", "RLIKE", "COLLATE", "BINARY",
      "CURRENT_TIMESTAMP", "CURRENT_DATE", "CURRENT_TIME",
      "LOCALTIME", "LOCALTIMESTAMP", "UTC_DATE", "UTC_TIME", "UTC_TIMESTAMP",
      "SQLITE_MASTER", "SQLITE_SCHEMA", "SQLITE_TEMP_MASTER", "SQLITE_TEMP_SCHEMA",
      "SQLITE_SEQUENCE", "INFORMATION_SCHEMA", "PERFORMANCE_SCHEMA", "MYSQL", "SYS",
      "CONFLICT", "DUPLICATE"
  };
  static constexpr std::array<std::string_view, 33> kStructuralParenKeywords = {
      "IN", "EXISTS", "AS", "AND", "OR", "NOT", "WHERE", "ON", "USING", "CASE",
      "WHEN", "THEN", "ELSE", "OVER", "FILTER", "FROM", "JOIN", "UNION",
      "INTERSECT", "EXCEPT", "ALL", "ANY", "SOME", "BETWEEN", "HAVING", "SELECT",
      "LIMIT", "OFFSET", "DISTINCT", "IS", "LIKE", "ESCAPE", "VALUES"
  };
  static constexpr std::array<std::string_view, 13> kAllowedFunctions = {
      "COUNT", "SUM", "MIN", "MAX", "AVG", "COALESCE", "NULLIF",
      "ABS", "LOWER", "UPPER", "LENGTH", "ROUND", "CAST"
  };

  std::string firstToken;
  std::string prevToken;
  std::size_t parenDepth = 0;
  bool inLimitClause = false;
  std::size_t limitParenDepth = 0;
  bool sawDot = false;
  std::size_t i = 0;
  while (i < sql.size()) {
    const auto c = static_cast<unsigned char>(sql[i]);
    if (std::isspace(c)) { ++i; continue; }
    // 命名只读查询一律拒绝所有注释形态（-- / # / /*...*/），彻底消除 MariaDB /*M!...*/ 与 -- 空白解析差异。
    if ((c == '-' && i + 1 < sql.size() && sql[i + 1] == '-') || c == '#'
        || (c == '/' && i + 1 < sql.size() && sql[i + 1] == '*')) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    // 禁止反引号与双引号标识符，仅允许无方言引号标准 ASCII 标识符和单引号字符串字面量。
    if (c == '"' || c == '`') return OFSN_ERR_PERMISSION_DENIED;
    if (c == '\'') {
      ++i;
      bool closed = false;
      while (i < sql.size()) {
        if (sql[i] == '\\') return OFSN_ERR_PERMISSION_DENIED;
        if (sql[i] == '\'') {
          if (i + 1 < sql.size() && sql[i + 1] == '\'') { i += 2; continue; }
          ++i;
          closed = true;
          break;
        }
        ++i;
      }
      if (!closed) return OFSN_ERR_INVALID_ARG;
      prevToken.clear();
      sawDot = false;
      continue;
    }
    // 禁止多语句分号、SQLite || 拼接 / MariaDB 逻辑 ||、&&、方括号标识符、反斜杠及非命名占位符。
    if (c == ';' || c == '[' || c == ']' || c == '\\' || c == '?' || c == '$' || c == '@') {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if ((c == '|' && i + 1 < sql.size() && sql[i + 1] == '|')
        || (c == '&' && i + 1 < sql.size() && sql[i + 1] == '&')) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (c == '(') {
      if (++parenDepth > OFSN_LIMIT_SQL_MAX_PAREN_DEPTH_HARD_MAX) return OFSN_ERR_INVALID_ARG;
      prevToken.clear();
      sawDot = false;
      ++i;
      continue;
    }
    if (c == ')') {
      if (parenDepth == 0) return OFSN_ERR_INVALID_ARG;
      --parenDepth;
      if (inLimitClause && parenDepth < limitParenDepth) inLimitClause = false;
      prevToken.clear();
      sawDot = false;
      ++i;
      continue;
    }
    if (c == ',') {
      if (inLimitClause && parenDepth == limitParenDepth) return OFSN_ERR_PERMISSION_DENIED;
      prevToken.clear();
      sawDot = false;
      ++i;
      continue;
    }
    if (c == '.') {
      sawDot = true;
      prevToken.clear();
      ++i;
      continue;
    }
    if (isWordStart(c)) {
      const std::size_t start = i++;
      while (i < sql.size() && isWordChar(static_cast<unsigned char>(sql[i]))) ++i;
      // 跳过命名参数 :name（前缀是 ':' 时不视为 SQL 关键字）
      if (start > 0 && sql[start - 1] == ':') {
        prevToken.clear();
        sawDot = false;
        continue;
      }
      const bool afterDot = sawDot;
      sawDot = false;
      const std::string token = upperAscii(sql.substr(start, i - start));
      if (firstToken.empty()) firstToken = token;
      if (containsToken(kForbiddenTokens, token)) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      if (prevToken == "FOR" && (token == "UPDATE" || token == "SHARE" || token == "NO")) {
        return OFSN_ERR_PERMISSION_DENIED;
      }
      if (token == "LIMIT") {
        inLimitClause = true;
        limitParenDepth = parenDepth;
      } else if (inLimitClause && parenDepth == limitParenDepth
          && (token == "UNION" || token == "INTERSECT" || token == "EXCEPT"
              || token == "FOR" || token == "INTO" || token == "WINDOW")) {
        inLimitClause = false;
      }
      // 词法识别函数调用（标识符后跳过空白紧跟 '('）：仅放行双端等价白名单函数与 SQL 结构关键字。
      std::size_t lookahead = i;
      while (lookahead < sql.size() && std::isspace(static_cast<unsigned char>(sql[lookahead]))) ++lookahead;
      if (lookahead < sql.size() && sql[lookahead] == '(') {
        if (afterDot) return OFSN_ERR_PERMISSION_DENIED;
        if (!containsToken(kStructuralParenKeywords, token) && !containsToken(kAllowedFunctions, token)) {
          return OFSN_ERR_PERMISSION_DENIED;
        }
      }
      prevToken = token;
      continue;
    }
    sawDot = false;
    ++i;
  }

  if (parenDepth != 0) return OFSN_ERR_INVALID_ARG;
  if (firstToken != "SELECT" && firstToken != "WITH") return OFSN_ERR_PERMISSION_DENIED;
  return OFSN_OK;
  });
}

}  // namespace ofsl::database
