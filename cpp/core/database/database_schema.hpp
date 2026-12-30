// @aiep ofsl-database-plan-0008-v2-18-pool-ddl-and-compression#feature/v218-database-expansion
#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_SCHEMA_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_SCHEMA_HPP_

// 受管结构化 DDL 的解析与方言 SQL 生成：只接受结构化 DTO，绝不拼接调用方自由 SQL。
#include "database_managed_common.hpp"

#include <set>
#include <string>
#include <vector>

namespace ofsl::database::managed_ext {

struct ColumnSpec final {
  std::string name;
  int type = 0;
  std::uint64_t maxLength = 0;
  bool hasMaxLength = false, nullable = true, primaryKey = false, unique = false, autoIncrement = false;
  const Json* defaultValue = nullptr;
};

struct IndexSpec final {
  std::string name;
  std::vector<std::string> columns;
  bool unique = false;
};

struct TableSpec final {
  std::string name;
  bool ifNotExists = false;
  std::vector<ColumnSpec> columns;
  std::vector<IndexSpec> indexes;
  std::vector<const Json*> checks;
};

// 校验索引/主键/唯一列的长度边界（文本 <= 191，二进制 <= 255）；非字符串/二进制列直接放行。
ofsn_status_t validateIndexedColumnLimit(int type, bool hasMaxLength, std::uint64_t maxLength) noexcept;

ofsn_status_t parseColumnSpec(const Json& value, ColumnSpec* output);
ofsn_status_t parseIndexSpec(const Json& value, IndexSpec* output);
ofsn_status_t parseTableSpec(const Json& value, TableSpec* output);

// 生成 CREATE TABLE 与随后的 CREATE INDEX 语句（按执行顺序）。
ofsn_status_t buildCreateTable(SqlDialect dialect, const TableSpec& table, std::vector<std::string>* statements);
// 单列定义，用于 CREATE TABLE 与 ALTER TABLE ADD COLUMN。
ofsn_status_t buildColumnDefinition(SqlDialect dialect, const ColumnSpec& column, bool inlineAutoPrimary,
    std::string* output);
ofsn_status_t buildCreateIndex(SqlDialect dialect, std::string_view table, const IndexSpec& index, bool ifNotExists,
    std::string* output);
std::string buildDropIndex(SqlDialect dialect, std::string_view table, std::string_view index, bool ifExists);

}  // namespace ofsl::database::managed_ext

#endif
