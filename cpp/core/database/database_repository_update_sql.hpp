#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_REPOSITORY_UPDATE_SQL_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_REPOSITORY_UPDATE_SQL_HPP_

#include "database_repository_mutation.hpp"

#include <string>

namespace ofsl::database {

struct RepositoryUpdateSqlItem final {
  runtime::DatabaseOperationTarget authorizerTarget;
  std::string sql;
  RepositoryParameterBindings bindings;
};

// 复用单项 update 的 SQL 构造、typed bind 与精确字段集合，供单项和批量写路径使用。
ofsn_status_t prepareRepositoryUpdateSqlItem(const runtime::DatabaseOperationTarget& target,
    const Json& entityId, const Json& patch,
    const Limits& limits,
    RepositoryUpdateSqlItem* item,
    ofsn_status_t limitExceededStatus = OFSN_ERR_RESOURCE_EXHAUSTED) noexcept;

// 调用方须在 runRepositoryMutationSql 的事务与 deadline 内执行。
ofsn_status_t executeRepositoryUpdateSqlItemDml(ofsn_database_session_t& session,
    const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
    NativeBusyDeadline& busy, void* item, RepositoryMutationExecution* execution) noexcept;

}  // namespace ofsl::database
#endif
