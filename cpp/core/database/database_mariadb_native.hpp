#ifndef OPENFSN_OFSL_CPP_CORE_DATABASE_MARIADB_NATIVE_HPP_
#define OPENFSN_OFSL_CPP_CORE_DATABASE_MARIADB_NATIVE_HPP_

// MariaDB/SOCI 后端会话、事务与元数据安全校验声明；未启用或 WASM 路径均返回 NOT_SUPPORTED。
#include "database_internal.h"

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::database {

ofsn_status_t openMariaDbDatabase(const NativeMapping& trusted, ofsn_database_session_t& session,
    const Deadline& deadline) noexcept;
ofsn_status_t runMariaDbTransaction(ofsn_database_session_t& session, const Deadline& deadline,
    const char* operation) noexcept;
ofsn_status_t readMariaDbSchemaVersion(ofsn_database_session_t& session, const Deadline& deadline,
    std::int64_t* output) noexcept;
ofsn_status_t readMariaDbSchemaVersion(ofsn_database_session_t& session, soci::session& conn,
    const Deadline& deadline, std::int64_t* output) noexcept;
bool mariadbTransactionStillActive(ofsn_database_session_t& session) noexcept;

// 反引号引用已由 Runtime 校验过的 ASCII 物理标识符，避免方言引号差异。
std::string quoteMariaDbIdentifier(std::string_view physicalName);

// 校验 MariaDB 物理表、列类型/可空性/非生成列及主键列序；forMutation 时额外拒绝外键与触发器。
ofsn_status_t verifyMariaDbPhysicalSchema(ofsn_database_session_t& session, const Deadline& deadline,
    const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields,
    bool forMutation, bool checkForeignKeys) noexcept;
ofsn_status_t verifyMariaDbPhysicalSchema(ofsn_database_session_t& session, soci::session& conn,
    const Deadline& deadline, const runtime::DatabaseOperationTarget& target,
    const std::vector<const runtime::DatabaseField*>& orderedKeyFields,
    bool forMutation, bool checkForeignKeys) noexcept;

// 统一将 MariaDB 错误码映射为与 SQLite 后端一致的 ofsn_status_t。
ofsn_status_t mapMariaDbErrno(unsigned int errNum, const Deadline& deadline) noexcept;
bool isMariaDbAbortableConstraintErrno(unsigned int errNum) noexcept;
bool isMariaDbRetryableLockErrno(unsigned int errNum) noexcept;

}  // namespace ofsl::database

#endif
