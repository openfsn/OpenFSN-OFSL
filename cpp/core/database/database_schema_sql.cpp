// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
// 受管结构化 DDL 解析与方言 SQL 生成（SQLite / MariaDB）。
#include "database_schema.hpp"

#include <algorithm>

namespace ofsl::database::managed_ext {
namespace {

constexpr std::size_t kMaxColumns = 128, kMaxIndexes = 32, kMaxChecks = 16, kMaxIndexColumns = 16, kMaxInList = 64;
constexpr std::uint64_t kMaxVarchar = 16383;
constexpr std::uint64_t kMaxIndexedText = 191;
constexpr std::uint64_t kMaxIndexedBytes = 255;

bool readTextArray(const Json* node, std::size_t maxCount, std::vector<std::string>* output) {
  if (!node || node->kind != Json::Kind::array || node->elements.empty() || node->elements.size() > maxCount) return false;
  output->clear();
  for (const auto& item : node->elements) {
    if (item.kind != Json::Kind::string || !validLowerIdentifier(item.stringValue)) return false;
    output->push_back(item.stringValue);
  }
  return true;
}

const char* compareOperator(int op) noexcept {
  switch (op) {
    case kEq: return " = ";
    case kNe: return " <> ";
    case kLt: return " < ";
    case kLte: return " <= ";
    case kGt: return " > ";
    case kGte: return " >= ";
    default: return nullptr;
  }
}

bool compatibleDefaultTag(int columnType, bool nullable, std::int32_t valueTag) noexcept {
  using Tag = runtime::DatabaseValueTag;
  if (static_cast<Tag>(valueTag) == Tag::Null) return nullable;
  switch (columnType) {
    case kInt64: return static_cast<Tag>(valueTag) == Tag::Int64;
    case kUInt64: return static_cast<Tag>(valueTag) == Tag::UInt64;
    case kFloat64: return static_cast<Tag>(valueTag) == Tag::Float64;
    case kBool: return static_cast<Tag>(valueTag) == Tag::Bool;
    case kText:
    case kVarchar: return static_cast<Tag>(valueTag) == Tag::Text;
    case kBytes: return static_cast<Tag>(valueTag) == Tag::Bytes;
    case kDecimal: return static_cast<Tag>(valueTag) == Tag::DecimalText;
    case kDate: return static_cast<Tag>(valueTag) == Tag::Date;
    case kUtcDateTime: return static_cast<Tag>(valueTag) == Tag::UtcDateTime;
    default: return false;
  }
}

// 渲染叶子比较；字段必须属于当前表，值仅经 renderLiteral 转为安全字面量。
ofsn_status_t renderLeaf(SqlDialect dialect, const std::set<std::string>& columns, const Json* field, int op,
    bool negate, const Json* value, const Json* values, std::size_t* leaves, std::string* output) {
  std::string name;
  if (!readString(field, &name) || columns.find(name) == columns.end()) return OFSN_ERR_INVALID_ARG;
  if (++*leaves > 64) return OFSN_ERR_RESOURCE_EXHAUSTED;
  std::string text = quote(dialect, name);
  if (op == kIsNull) text += " IS NULL";
  else if (op == kIsNotNull) text += " IS NOT NULL";
  else if (op == kIn) {
    if (!values || values->kind != Json::Kind::array || values->elements.empty() || values->elements.size() > kMaxInList)
      return OFSN_ERR_INVALID_ARG;
    text += " IN (";
    for (std::size_t i = 0; i < values->elements.size(); ++i) {
      std::string literal;
      const auto status = renderLiteral(values->elements[i], &literal);
      if (status != OFSN_OK || literal == "NULL") return OFSN_ERR_INVALID_ARG;
      text += (i ? ", " : "") + literal;
    }
    text += ")";
  } else {
    const auto* symbol = compareOperator(op);
    std::string literal;
    if (!symbol || isNull(value) || renderLiteral(*value, &literal) != OFSN_OK || literal == "NULL") return OFSN_ERR_INVALID_ARG;
    text += symbol + literal;
  }
  *output = negate ? "NOT (" + text + ")" : "(" + text + ")";
  return OFSN_OK;
}

ofsn_status_t combine(int op, bool negate, const std::vector<std::string>& children, std::string* output) {
  if (children.empty() || (op == kNot && children.size() != 1)) return OFSN_ERR_INVALID_ARG;
  std::string text;
  if (op == kNot) text = "NOT " + children.front();
  else {
    const char* joiner = op == kAnd ? " AND " : " OR ";
    for (std::size_t i = 0; i < children.size(); ++i) text += (i ? joiner : "") + children[i];
  }
  *output = negate ? "NOT (" + text + ")" : "(" + text + ")";
  return OFSN_OK;
}

ofsn_status_t renderAtom(SqlDialect dialect, const std::set<std::string>& columns, const Json& atom, std::size_t* leaves,
    std::string* output) {
  std::int64_t op = 0;
  bool negate = false;
  if (atom.kind != Json::Kind::object || !readInt(member(atom, "op"), &op) || !readBool(member(atom, "negate"), &negate))
    return OFSN_ERR_INVALID_ARG;
  return renderLeaf(dialect, columns, member(atom, "field"), static_cast<int>(op), negate, member(atom, "value"),
      member(atom, "values"), leaves, output);
}

ofsn_status_t renderCheck(SqlDialect dialect, const std::set<std::string>& columns, const Json& expr, std::string* output) {
  if (expr.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
  std::int64_t op = 0;
  bool negate = false;
  if (!readInt(member(expr, "op"), &op) || !readBool(member(expr, "negate"), &negate) || op < kEq || op > kNot)
    return OFSN_ERR_INVALID_ARG;
  std::string name, body;
  std::size_t leaves = 0;
  const auto* nameNode = member(expr, "name");
  if (!isNull(nameNode) && (!readString(nameNode, &name) || !validLowerIdentifier(name))) return OFSN_ERR_INVALID_ARG;
  if (!isNull(member(expr, "field"))) {
    const auto status = renderLeaf(dialect, columns, member(expr, "field"), static_cast<int>(op), negate,
        member(expr, "value"), member(expr, "values"), &leaves, &body);
    if (status != OFSN_OK) return status;
  } else {
    if (op != kAnd && op != kOr && op != kNot) return OFSN_ERR_INVALID_ARG;
    std::vector<std::string> children;
    if (const auto* atoms = member(expr, "atoms"); !isNull(atoms)) {
      if (atoms->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
      for (const auto& atom : atoms->elements) {
        std::string text;
        const auto status = renderAtom(dialect, columns, atom, &leaves, &text);
        if (status != OFSN_OK) return status;
        children.push_back(std::move(text));
      }
    }
    if (const auto* terms = member(expr, "terms"); !isNull(terms)) {
      if (terms->kind != Json::Kind::array) return OFSN_ERR_INVALID_ARG;
      for (const auto& term : terms->elements) {
        std::int64_t termOp = 0;
        bool termNegate = false;
        const auto* termAtoms = member(term, "atoms");
        if (term.kind != Json::Kind::object || !readInt(member(term, "op"), &termOp) || !readBool(member(term, "negate"), &termNegate)
            || (termOp != kAnd && termOp != kOr && termOp != kNot) || !termAtoms || termAtoms->kind != Json::Kind::array)
          return OFSN_ERR_INVALID_ARG;
        std::vector<std::string> inner;
        for (const auto& atom : termAtoms->elements) {
          std::string text;
          const auto status = renderAtom(dialect, columns, atom, &leaves, &text);
          if (status != OFSN_OK) return status;
          inner.push_back(std::move(text));
        }
        std::string group;
        const auto status = combine(static_cast<int>(termOp), termNegate, inner, &group);
        if (status != OFSN_OK) return status;
        children.push_back(std::move(group));
      }
    }
    const auto status = combine(static_cast<int>(op), negate, children, &body);
    if (status != OFSN_OK) return status;
  }
  *output = (name.empty() ? "" : "CONSTRAINT " + quote(dialect, name) + " ") + "CHECK " + body;
  return OFSN_OK;
}

std::string declaredType(SqlDialect dialect, const ColumnSpec& c) {
  if (dialect == SqlDialect::Sqlite) {
    switch (c.type) {
      case kInt64: return "INTEGER";
      case kUInt64: return "UINT64";
      case kFloat64: return "REAL";
      case kBool: return "BOOL";
      case kText: return "TEXT";
      case kVarchar: return "VARCHAR(" + std::to_string(c.maxLength) + ")";
      case kBytes: return c.hasMaxLength ? "BLOB(" + std::to_string(c.maxLength) + ")" : "BLOB";
      case kDecimal: return "DECIMALTEXT";
      case kDate: return "DATETEXT";
      default: return "UTCDATETIMETEXT";
    }
  }
  switch (c.type) {
    case kInt64: return "BIGINT";
    case kUInt64: return "BIGINT UNSIGNED";
    case kFloat64: return "DOUBLE";
    case kBool: return "TINYINT(1)";
    case kText: return c.hasMaxLength ? "VARCHAR(" + std::to_string(c.maxLength) + ")" : "LONGTEXT";
    case kVarchar: return "VARCHAR(" + std::to_string(c.maxLength) + ")";
    case kBytes: return c.hasMaxLength ? "VARBINARY(" + std::to_string(c.maxLength) + ")" : "LONGBLOB";
    case kDecimal: return "DECIMAL(38,10)";
    case kDate: return "DATE";
    default: return "DATETIME(6)";
  }
}

}  // namespace

ofsn_status_t validateIndexedColumnLimit(int type, bool hasMaxLength, std::uint64_t maxLength) noexcept {
  if (type == kText || type == kVarchar) {
    return (hasMaxLength && maxLength >= 1 && maxLength <= kMaxIndexedText) ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  if (type == kBytes) {
    return (hasMaxLength && maxLength >= 1 && maxLength <= kMaxIndexedBytes) ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

ofsn_status_t parseColumnSpec(const Json& value, ColumnSpec* out) {
  if (!out || value.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
  std::int64_t type = 0;
  ColumnSpec c;
  if (!readString(member(value, "name"), &c.name) || !validLowerIdentifier(c.name) || !readInt(member(value, "type"), &type)
      || type < kInt64 || type > kUtcDateTime || !readBool(member(value, "nullable"), &c.nullable)
      || !readBool(member(value, "primaryKey"), &c.primaryKey) || !readBool(member(value, "unique"), &c.unique)
      || !readBool(member(value, "autoIncrement"), &c.autoIncrement)) return OFSN_ERR_INVALID_ARG;
  c.type = static_cast<int>(type);
  if (const auto* max = member(value, "maxLength"); !isNull(max)) {
    if (!readUInt(max, &c.maxLength) || c.maxLength == 0 || c.maxLength > kMaxVarchar) return OFSN_ERR_INVALID_ARG;
    c.hasMaxLength = true;
  }
  if (c.type == kVarchar && !c.hasMaxLength) return OFSN_ERR_INVALID_ARG;
  if (c.hasMaxLength && c.type != kText && c.type != kVarchar && c.type != kBytes) return OFSN_ERR_INVALID_ARG;
  if (c.type == kText && c.hasMaxLength) c.type = kVarchar;
  if (c.primaryKey) c.nullable = false;
  if ((c.primaryKey || c.unique) && validateIndexedColumnLimit(c.type, c.hasMaxLength, c.maxLength) != OFSN_OK)
    return OFSN_ERR_INVALID_ARG;
  if (c.autoIncrement && (!c.primaryKey || c.type != kInt64)) return OFSN_ERR_INVALID_ARG;
  if (const auto* def = member(value, "defaultValue"); !isNull(def)) {
    if (c.autoIncrement) return OFSN_ERR_INVALID_ARG;
    std::int32_t defTag = 0;
    if (!readValueTag(*def, &defTag) || !compatibleDefaultTag(c.type, c.nullable, defTag)) return OFSN_ERR_INVALID_ARG;
    c.defaultValue = def;
  }
  *out = std::move(c);
  return OFSN_OK;
}

ofsn_status_t parseIndexSpec(const Json& value, IndexSpec* out) {
  if (!out || value.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
  IndexSpec idx;
  if (!readString(member(value, "name"), &idx.name) || !validLowerIdentifier(idx.name)
      || !readTextArray(member(value, "columns"), kMaxIndexColumns, &idx.columns) || !readBool(member(value, "unique"), &idx.unique))
    return OFSN_ERR_INVALID_ARG;
  *out = std::move(idx);
  return OFSN_OK;
}

ofsn_status_t parseTableSpec(const Json& value, TableSpec* out) {
  if (!out || value.kind != Json::Kind::object) return OFSN_ERR_INVALID_ARG;
  TableSpec t;
  const auto* columns = member(value, "columns");
  const auto* indexes = member(value, "indexes");
  const auto* checks = member(value, "checks");
  if (!readString(member(value, "name"), &t.name) || !validLowerIdentifier(t.name) || !readBool(member(value, "ifNotExists"), &t.ifNotExists)
      || !columns || columns->kind != Json::Kind::array || columns->elements.empty() || columns->elements.size() > kMaxColumns
      || !indexes || indexes->kind != Json::Kind::array || indexes->elements.size() > kMaxIndexes
      || !checks || checks->kind != Json::Kind::array || checks->elements.size() > kMaxChecks) return OFSN_ERR_INVALID_ARG;
  std::set<std::string> names;
  std::size_t pkCount = 0;
  for (const auto& item : columns->elements) {
    ColumnSpec c;
    const auto status = parseColumnSpec(item, &c);
    if (status != OFSN_OK) return status;
    if (!names.insert(c.name).second) return OFSN_ERR_INVALID_ARG;
    pkCount += c.primaryKey ? 1U : 0U;
    t.columns.push_back(std::move(c));
  }
  for (const auto& c : t.columns) if (c.autoIncrement && pkCount != 1) return OFSN_ERR_INVALID_ARG;
  std::set<std::string> indexNames;
  for (const auto& item : indexes->elements) {
    IndexSpec idx;
    const auto status = parseIndexSpec(item, &idx);
    if (status != OFSN_OK) return status;
    if (!indexNames.insert(idx.name).second) return OFSN_ERR_INVALID_ARG;
    for (const auto& col : idx.columns) {
      const auto found = std::find_if(t.columns.begin(), t.columns.end(), [&](const ColumnSpec& c) { return c.name == col; });
      if (found == t.columns.end()) return OFSN_ERR_INVALID_ARG;
      if (validateIndexedColumnLimit(found->type, found->hasMaxLength, found->maxLength) != OFSN_OK)
        return OFSN_ERR_INVALID_ARG;
    }
    t.indexes.push_back(std::move(idx));
  }
  for (const auto& item : checks->elements) t.checks.push_back(&item);
  *out = std::move(t);
  return OFSN_OK;
}

ofsn_status_t buildColumnDefinition(SqlDialect dialect, const ColumnSpec& c, bool inlineAutoPrimary,
    std::string* output) {
  if (!output) return OFSN_ERR_NULL_PTR;
  const bool sqlite = dialect == SqlDialect::Sqlite;
  std::string text = quote(dialect, c.name) + " ";
  if (sqlite && inlineAutoPrimary) {
    *output = text + "INTEGER PRIMARY KEY AUTOINCREMENT";
    return OFSN_OK;
  }
  text += declaredType(dialect, c);
  if (!c.nullable) text += " NOT NULL";
  if (!sqlite && c.autoIncrement) text += " AUTO_INCREMENT";
  if (c.unique && !c.primaryKey) text += " UNIQUE";
  if (c.defaultValue) {
    std::string literal;
    const auto status = renderLiteral(*c.defaultValue, &literal);
    if (status != OFSN_OK) return status;
    text += " DEFAULT " + (literal.rfind('-', 0) == 0 ? "(" + literal + ")" : literal);
  }
  if (c.type == kBool) text += " CHECK (" + quote(dialect, c.name) + " IN (0, 1))";
  if (sqlite && c.type == kUInt64) text += " CHECK (" + quote(dialect, c.name) + " >= 0)";
  *output = std::move(text);
  return OFSN_OK;
}

ofsn_status_t buildCreateTable(SqlDialect dialect, const TableSpec& t, std::vector<std::string>* statements) {
  if (!statements) return OFSN_ERR_NULL_PTR;
  const bool sqlite = dialect == SqlDialect::Sqlite;
  std::set<std::string> columnNames;
  std::vector<std::string> primary;
  for (const auto& c : t.columns) {
    columnNames.insert(c.name);
    if (c.primaryKey) primary.push_back(c.name);
  }
  const bool inlineAuto = sqlite && primary.size() == 1 && std::any_of(t.columns.begin(), t.columns.end(),
      [](const ColumnSpec& c) { return c.autoIncrement && c.type == kInt64; });
  std::string sql = std::string("CREATE TABLE ") + (t.ifNotExists ? "IF NOT EXISTS " : "") + quote(dialect, t.name) + " (";
  bool first = true;
  for (const auto& c : t.columns) {
    std::string definition;
    const auto status = buildColumnDefinition(dialect, c, inlineAuto && c.autoIncrement, &definition);
    if (status != OFSN_OK) return status;
    sql += (first ? "" : ", ") + definition;
    first = false;
  }
  if (!primary.empty() && !inlineAuto) {
    sql += ", PRIMARY KEY (";
    for (std::size_t i = 0; i < primary.size(); ++i) sql += (i ? ", " : "") + quote(dialect, primary[i]);
    sql += ")";
  }
  for (const auto* check : t.checks) {
    std::string text;
    const auto status = renderCheck(dialect, columnNames, *check, &text);
    if (status != OFSN_OK) return status;
    sql += ", " + text;
  }
  sql += ")";
  if (!sqlite) sql += " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin";
  statements->clear();
  statements->push_back(std::move(sql));
  for (const auto& idx : t.indexes) {
    std::string text;
    const auto status = buildCreateIndex(dialect, t.name, idx, false, &text);
    if (status != OFSN_OK) return status;
    statements->push_back(std::move(text));
  }
  return OFSN_OK;
}

ofsn_status_t buildCreateIndex(SqlDialect dialect, std::string_view table, const IndexSpec& idx, bool ifNotExists,
    std::string* output) {
  if (!output || !validLowerIdentifier(table) || !validLowerIdentifier(idx.name) || idx.columns.empty())
    return OFSN_ERR_INVALID_ARG;
  std::string sql = std::string("CREATE ") + (idx.unique ? "UNIQUE " : "") + "INDEX " + (ifNotExists ? "IF NOT EXISTS " : "")
      + quote(dialect, idx.name) + " ON " + quote(dialect, table) + " (";
  for (std::size_t i = 0; i < idx.columns.size(); ++i) {
    if (!validLowerIdentifier(idx.columns[i])) return OFSN_ERR_INVALID_ARG;
    sql += (i ? ", " : "") + quote(dialect, idx.columns[i]);
  }
  *output = sql + ")";
  return OFSN_OK;
}

std::string buildDropIndex(SqlDialect dialect, std::string_view table, std::string_view index, bool ifExists) {
  std::string sql = std::string("DROP INDEX ") + (ifExists ? "IF EXISTS " : "") + quote(dialect, index);
  if (dialect == SqlDialect::MariaDb) sql += " ON " + quote(dialect, table);
  return sql;
}

}  // namespace ofsl::database::managed_ext
