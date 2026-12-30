#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_FILTER_SQL_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_FILTER_SQL_HPP_

// 结构化实体过滤条件、排序分页与命名只读查询 SQL 的方言无关校验与编译层。
#include "database_repository_sql.hpp"

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::database {

enum class SqlDialect : std::uint8_t { Sqlite = 0, MariaDb = 1 };

struct CompiledFilter final {
  std::string whereClause;
  std::vector<const runtime::DatabaseField*> referencedFields;
  std::vector<runtime::DatabaseValueDefinition> paramDefinitions;
  std::vector<std::string> bindingNames;
  Json paramValuesObject;
};

struct CompiledFindOptions final {
  std::string orderByClause;
  std::vector<const runtime::DatabaseField*> referencedFields;
  std::vector<const runtime::DatabaseField*> projectionFields;
  std::uint32_t limit = 0;
  bool hasExplicitLimit = false;
  std::uint64_t offset = 0;
  bool hasOffset = false;
};

std::string quoteDialectIdentifier(SqlDialect dialect, std::string_view physicalName);

// 校验并构造 WHERE 谓词；requireNonEmpty=true 用于 updateBy/removeBy 防止误全表改删。
ofsn_status_t compileEntityFilter(SqlDialect dialect, const runtime::DatabaseOperationTarget& target,
    const Json& filterJson, const Limits& limits, bool requireNonEmpty,
    std::size_t reservedParameterCount, CompiledFilter* output) noexcept;

// 校验并构造 ORDER BY / LIMIT / OFFSET；singleRowMode=true 用于 findOneBy。
ofsn_status_t compileFindOptions(SqlDialect dialect, const runtime::DatabaseOperationTarget& target,
    const Json& optionsJson, const Limits& limits, bool singleRowMode,
    CompiledFindOptions* output) noexcept;

// 校验 catalog.statements 只读查询 SQL：单语句、仅 SELECT/WITH、禁止写/锁/文件关键字。
ofsn_status_t validateReadOnlyStatementSql(std::string_view sql, const Limits& limits) noexcept;

}  // namespace ofsl::database

#endif
