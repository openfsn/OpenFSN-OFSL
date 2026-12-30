#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_REPOSITORY_MUTATION_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_REPOSITORY_MUTATION_HPP_

#include "database_repository_sql.hpp"

namespace ofsl::database {

struct RepositoryMutationReceipts final {
  ofstd::ByteStorage committed;
  ofstd::ByteStorage uncommitted;
  ofstd::ByteStorage unknown;
};

struct RepositoryMutationExecution final {
  bool executeAttempted = false;
  long long affectedRows = -1;
  int sqliteResult = 0;
  int sqliteExtendedResult = 0;
};

using RepositoryMutationSqlOperation = ofsn_status_t (*)(ofsn_database_session_t&, const Deadline&,
    const runtime::DatabaseOperationTarget&, NativeBusyDeadline&, void*, RepositoryMutationExecution*) noexcept;

// 共享 DML 的 receipt 容量预检、事务、回滚及 UNKNOWN 终态；调用方须持有 SessionLease
// 并在 exact Execute/entity OperationTicket 回调内调用。operation 仅经 SOCI 执行一条受控写语句；
// executeAttempted 一经置位必须保持为真以保障回滚判断。
ofsn_status_t runRepositoryMutationSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const RepositoryMutationReceipts& receipts,
    RepositoryMutationSqlOperation operation, void* operationContext, ofsn_status_t incompleteRowsStatus,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

// 只允许字段精确匹配 target.fields 的单记录 INSERT；主键必须显式提供，不读取或推测生成键。
ofsn_status_t runRepositoryInsertSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& record,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* length) noexcept;

// 仅接受一个完整显式单列主键和非空、可更新的非主键字段 patch；
// 同一 mutation runner 负责回执预检、事务及 UNKNOWN 终态。
ofsn_status_t runRepositoryUpdateSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId, const Json& patch,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* length) noexcept;

// 供 Core 的 repository.remove 授权回调调用。调用方须持有同一 SessionLease，
// 且在 exact Execute/entity OperationTicket 回调中运行。本函数按固定 SQL 分别
// 安装元数据与 DML Authorizer；必须拒绝 trigger source 和所有非 target DML。
// EntityId 必须是已用 EntityId descriptor 解码的完整值；输出回执在 DML 前完成编码和容量核验。
ofsn_status_t runRepositoryRemoveSql(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target, const Json& entityId,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* length) noexcept;

}  // namespace ofsl::database
#endif
